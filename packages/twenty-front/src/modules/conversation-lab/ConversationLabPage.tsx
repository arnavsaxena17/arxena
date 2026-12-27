import { useCallback, useEffect, useMemo, useState } from 'react';
import { REACT_APP_SERVER_BASE_URL } from '~/config';
import { styled } from '@linaria/react';
import { Button } from 'twenty-ui/input';
import { themeCssVariables } from 'twenty-ui/theme-constants';
import { useConversationLabRecords } from '@/conversation-lab/useConversationLabRecords';
import { useDeleteOneRecord } from '@/object-record/hooks/useDeleteOneRecord';
import { PageBody } from '@/ui/layout/page/components/PageBody';
import { PageContainer } from '@/ui/layout/page/components/PageContainer';
import { PageHeader } from '@/ui/layout/page/components/PageHeader';

type Lane = 'Recruiter' | 'Client' | 'Candidate';
type Entry = { from: 'You' | 'Agent' | Lane; text: string; time: string; channel: 'In app' | 'WhatsApp' | 'WhatsApp simulation' | 'Email' | 'Calendar' };
type LabContact = { id: string; recordId: string; lane: Lane; name: string; org: string; phone: string; existingMessages?: Array<{ id?: string; message?: string | null; name?: string | null; createdAt?: string | null; typeOfMessage?: string | null }> };
type TranscriptMessage = { id: string; source: string; message?: string | null; name?: string | null; typeOfMessage?: string | null; externalMessageId?: string | null; phoneFrom?: string | null; phoneTo?: string | null; channel?: string | null; createdAt?: string | null };
type Lead = { id: string; phoneE164: string; lane: string | null; stage: string; details: string | null; updatedAt: string };

const scenarios = [
  { id: 'brief', name: 'Project brief intake', lane: 'Client' as Lane, message: 'We need a senior product designer with healthcare experience. Can you share a plan?', expected: 'Clarify scope, timeline, and must-have experience.' },
  { id: 'update', name: 'Project update', lane: 'Client' as Lane, message: 'How is the search progressing this week?', expected: 'Summarize sourcing progress and next steps.' },
  { id: 'shortlist', name: 'Shortlist sharing & feedback', lane: 'Client' as Lane, message: 'I reviewed the shortlist. Can you tell me more about the first candidate?', expected: 'Reference shortlist feedback and candidate context.' },
  { id: 'sourcing', name: 'Replay sourcing results', lane: 'Recruiter' as Lane, message: 'Replay the saved sourcing results for the project.', expected: 'Use saved fixture results; no live provider call.' },
  { id: 'candidate', name: 'Candidate conversation', lane: 'Candidate' as Lane, message: 'I am interested. What does the role involve?', expected: 'Explain the opportunity and ask a relevant next question.' },
  { id: 'interview', name: 'Interview coordination', lane: 'Candidate' as Lane, message: 'Tuesday afternoon works for my interview.', expected: 'Confirm availability and record interview milestone.' },
  { id: 'offer', name: 'Offer discussion', lane: 'Candidate' as Lane, message: 'I have received the offer. Can we discuss the start date?', expected: 'Respond to offer question and update offer milestone.' },
  { id: 'joining', name: 'Joining check-in', lane: 'Candidate' as Lane, message: 'I am all set for my first day next Monday.', expected: 'Acknowledge joining and record lifecycle milestone.' },
];
const key = 'arx-conversation-lab-v1';
const loadHistory = (): Record<string, Entry[]> => {
  try { return JSON.parse(localStorage.getItem(key) ?? '{}') as Record<string, Entry[]>; } catch { return {}; }
};

const Shell = styled.div`display:flex; flex-direction:column; gap:16px; padding:16px 24px 28px; height:100%; overflow:auto; background:${themeCssVariables.background.secondary};`;
const Bar = styled.div`display:flex; align-items:center; gap:10px; flex-wrap:wrap; background:${themeCssVariables.background.primary}; border:1px solid ${themeCssVariables.border.color.light}; border-radius:10px; padding:12px 14px;`;
const Select = styled.select`height:34px; border:1px solid ${themeCssVariables.border.color.medium}; border-radius:6px; background:${themeCssVariables.background.primary}; color:${themeCssVariables.font.color.primary}; padding:0 10px; font-size:13px;`;
const Badge = styled.span`font-size:11px; color:#17795c; background:#e8f6ef; border-radius:20px; padding:5px 9px; font-weight:600;`;
const Grid = styled.div`display:grid; grid-template-columns:repeat(3,minmax(240px,1fr)); gap:12px; @media(max-width:900px){grid-template-columns:1fr;}`;
const Card = styled.section`display:flex; flex-direction:column; min-height:420px; background:${themeCssVariables.background.primary}; border:1px solid ${themeCssVariables.border.color.light}; border-radius:10px; overflow:hidden;`;
const CardHead = styled.div`display:flex; flex-direction:column; gap:8px; padding:14px; border-bottom:1px solid ${themeCssVariables.border.color.light};`;
const HeadLine = styled.div`display:flex; justify-content:space-between; align-items:center; font-weight:600; color:${themeCssVariables.font.color.primary};`;
const Transcript = styled.div`display:flex; flex:1; flex-direction:column; gap:10px; overflow:auto; min-height:220px; padding:14px;`;
const Bubble = styled.div<{ $mine?: boolean }>`align-self:${({$mine})=>$mine?'flex-end':'flex-start'}; max-width:88%; border-radius:10px; padding:9px 11px; background:${({$mine})=>$mine?'#e9f2ff':'#f3f4f6'}; color:${themeCssVariables.font.color.primary}; font-size:13px; line-height:1.45; white-space:pre-wrap;`;
const Meta = styled.div`font-size:10px; color:${themeCssVariables.font.color.tertiary}; margin-top:4px;`;
const Composer = styled.div`display:flex; gap:7px; padding:11px; border-top:1px solid ${themeCssVariables.border.color.light};`;
const Input = styled.input`min-width:0; flex:1; height:34px; border:1px solid ${themeCssVariables.border.color.medium}; border-radius:6px; padding:0 9px; font-size:12px;`;
const Lower = styled.div`display:grid; grid-template-columns:minmax(280px,1.3fr) minmax(240px,1fr); gap:12px; @media(max-width:760px){grid-template-columns:1fr;}`;
const Panel = styled.section`background:${themeCssVariables.background.primary}; border:1px solid ${themeCssVariables.border.color.light}; border-radius:10px; padding:14px;`;
const ScenarioList = styled.div`display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:7px; margin-top:10px; @media(max-width:600px){grid-template-columns:1fr;}`;
const Scenario = styled.button<{ $active?: boolean }>`text-align:left; border:1px solid ${({$active})=>$active?'#2f6fed':themeCssVariables.border.color.light}; border-radius:8px; padding:9px; cursor:pointer; background:${({$active})=>$active?'#f0f5ff':themeCssVariables.background.primary}; color:${themeCssVariables.font.color.primary}; font-size:12px;`;
const Small = styled.div`font-size:12px; color:${themeCssVariables.font.color.secondary}; line-height:1.55;`;
const Result = styled.div`display:flex; justify-content:space-between; padding:9px 0; border-top:1px solid ${themeCssVariables.border.color.light}; font-size:12px;`;
const Overlay = styled.div`position:fixed; inset:0; z-index:1000; background:#11182777; display:grid; place-items:center; padding:20px;`;
const Dialog = styled.div`max-width:460px; width:100%; background:${themeCssVariables.background.primary}; border-radius:12px; padding:20px; box-shadow:0 20px 60px #0003;`;
const Textarea = styled.textarea`box-sizing:border-box; width:100%; min-height:100px; margin:12px 0; border:1px solid ${themeCssVariables.border.color.medium}; border-radius:8px; padding:10px; font:inherit; color:${themeCssVariables.font.color.primary};`;
const LeadRow = styled.button`display:flex; justify-content:space-between; width:100%; text-align:left; border:1px solid ${themeCssVariables.border.color.light}; border-radius:8px; padding:9px; margin-top:7px; cursor:pointer; background:${themeCssVariables.background.primary}; color:${themeCssVariables.font.color.primary}; font-size:12px;`;

const formatTime = (value?: string | null) =>
  value ? new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export const ConversationLabPage = () => {
  const [history, setHistory] = useState<Record<string, Entry[]>>(loadHistory);
  const [transcripts, setTranscripts] = useState<Record<string, TranscriptMessage[]>>({});
  const [leads, setLeads] = useState<Lead[]>([]);
  const [manualPhone, setManualPhone] = useState('');
  const [manualMessage, setManualMessage] = useState('');
  const [manualBusy, setManualBusy] = useState(false);
  const data = useConversationLabRecords();
  const contacts = useMemo<LabContact[]>(() => {
    const recruiter = data.currentMember;
    const mapped: LabContact[] = recruiter ? [{ id: `recruiter:${recruiter.id}`, recordId: recruiter.id, lane: 'Recruiter', name: `${recruiter.name.firstName} ${recruiter.name.lastName}`.trim(), org: 'Workspace recruiter', phone: data.recruiterRecord?.phoneNumber ?? recruiter.phoneNumber ?? '', existingMessages: data.recruiterRecord?.chatMessages?.edges?.flatMap((edge) => edge?.node ? [edge.node] : []) }] : [];
    for (const client of data.clientContacts) {
      const fullName = `${client.person?.name?.firstName ?? ''} ${client.person?.name?.lastName ?? ''}`.trim();
      mapped.push({ id: `client:${client.id}`, recordId: client.id, lane: 'Client', name: fullName || `Client contact ${client.id.slice(0, 8)}`, org: [client.company?.name || 'Client organization', client.project?.name].filter(Boolean).join(' · '), phone: client.person?.phones?.primaryPhoneNumber ?? '', existingMessages: client.chatMessages?.edges?.flatMap((edge) => edge?.node ? [edge.node] : []) });
    }
    for (const candidate of data.candidates) {
      mapped.push({ id: `candidate:${candidate.id}`, recordId: candidate.id, lane: 'Candidate', name: candidate.name || `Candidate ${candidate.id.slice(0, 8)}`, org: 'Candidate', phone: candidate.people?.phones?.primaryPhoneNumber ?? '', existingMessages: candidate.chatMessages?.edges?.flatMap((edge) => edge?.node ? [edge.node] : []) });
    }
    return mapped;
  }, [data.candidates, data.clientContacts, data.currentMember, data.recruiterRecord]);
  const [selected, setSelected] = useState<Record<Lane, string>>({ Recruiter: '', Client: '', Candidate: '' });
  const [drafts, setDrafts] = useState<Record<Lane, string>>({ Recruiter: '', Client: '', Candidate: '' });
  const [scenarioId, setScenarioId] = useState('brief');
  const [approval, setApproval] = useState<{ contact: LabContact; message: string } | null>(null);
  const [ratings, setRatings] = useState<Record<string, string>>({});
  const { deleteOneRecord: deleteChatMessage } = useDeleteOneRecord({ objectNameSingular: 'chatMessage' });
  const scenario = scenarios.find((item) => item.id === scenarioId)!;
  const recipient = useMemo(() => contacts.find((c) => c.id === selected[scenario.lane]) ?? contacts.find((c) => c.lane === scenario.lane), [contacts, selected, scenario.lane]);
  const contactForLane = (lane: Lane) => contacts.find((c) => c.id === selected[lane]) ?? contacts.find((c) => c.lane === lane);
  const persist = (next: Record<string, Entry[]>) => { setHistory(next); localStorage.setItem(key, JSON.stringify(next)); };
  const addEntry = (contactId: string, entry: Entry) => persist({ ...history, [contactId]: [...(history[contactId] ?? []), entry] });

  const fetchTranscript = useCallback(async (phone: string) => {
    const digits = phone.replace(/\D/g, '');
    if (digits.length < 10) return;
    const response = await fetch(`${REACT_APP_SERVER_BASE_URL}/webhook/lab/transcript?phone=${digits}`);
    if (!response.ok) return;
    const result = await response.json() as { messages?: TranscriptMessage[] };
    setTranscripts((prev) => ({ ...prev, [digits]: result.messages ?? [] }));
  }, []);

  const fetchLeads = useCallback(async () => {
    const response = await fetch(`${REACT_APP_SERVER_BASE_URL}/webhook/lab/leads`);
    if (!response.ok) return;
    const result = await response.json() as { leads?: Lead[] };
    setLeads(result.leads ?? []);
  }, []);

  useEffect(() => {
    void fetchLeads();
  }, [fetchLeads]);

  const sendAsPhone = async (phone: string, message: string) => {
    const digits = phone.replace(/\D/g, '');
    if (digits.length < 10 || !message.trim()) return;
    const response = await fetch(`${REACT_APP_SERVER_BASE_URL}/webhook/lab/inbound`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fromPhone: digits, message: message.trim() }),
    });
    const result = await response.json() as { message?: string };
    if (!response.ok) throw new Error(result.message || 'WhatsApp simulation failed');
    for (let attempt = 0; attempt < 20; attempt++) {
      await new Promise((resolve) => window.setTimeout(resolve, 1500));
      await fetchTranscript(digits);
    }
    await fetchLeads();
  };

  const send = async (lane: Lane, overrideMessage?: string) => {
    const contact = contactForLane(lane);
    if (!contact || !contact.phone) return;
    const message = (overrideMessage ?? drafts[lane]).trim(); if (!message) return;
    setDrafts({ ...drafts, [lane]: '' });
    addEntry(contact.id, { from: lane, text: message, time: formatTime(), channel: 'WhatsApp simulation' });
    try {
      await sendAsPhone(contact.phone, message);
    } catch (error) {
      addEntry(contact.id, { from: 'Agent', text: `Simulation error: ${error instanceof Error ? error.message : 'request failed'}`, time: formatTime(), channel: 'WhatsApp simulation' });
    }
  };

  const sendManual = async () => {
    if (!manualPhone.trim() || !manualMessage.trim()) return;
    setManualBusy(true);
    try {
      await sendAsPhone(manualPhone, manualMessage);
      setManualMessage('');
    } catch (error) {
      window.alert(error instanceof Error ? error.message : 'request failed');
    } finally {
      setManualBusy(false);
    }
  };

  const runScenario = () => {
    const contact = contactForLane(scenario.lane);
    if (!contact) return;
    void send(scenario.lane, scenario.message);
  };
  const approveSend = () => {
    if (!approval || !contacts.some((c) => c.id === approval.contact.id)) return;
    addEntry(approval.contact.id, { from:approval.contact.lane, text:`[WhatsApp approval preview] ${approval.message}`, time:formatTime(), channel:'WhatsApp' });
    setApproval(null);
  };
  const resetLane = async (lane: Lane) => {
    const contact = contactForLane(lane);
    if (!contact || !window.confirm(`Clear this lab conversation? Only lab-tagged chat messages will be deleted from the CRM.`)) return;
    const digits = contact.phone.replace(/\D/g, '');
    for (const message of transcripts[digits] ?? []) {
      if (message.source === 'workspace') await deleteChatMessage(message.id);
    }
    const next = { ...history }; delete next[contact.id]; persist(next);
    await Promise.all([data.refetchCandidates(), data.refetchClientContacts(), data.refetchRecruiterRecord(), fetchTranscript(digits)]);
  };

  return <PageContainer><PageHeader title="Conversation Lab" /><PageBody><Shell>
    <Bar><Badge>SIMULATOR MODE</Badge><Small>Each turn enters the same WhatsApp webhook dispatcher; inbound and outbound are saved in the usual CRM tables and the lab reads them back by phone number.</Small><span style={{flex:1}}/><Button title="Run selected scenario" size="small" onClick={runScenario}/></Bar>
    <Grid>{(['Recruiter','Client','Candidate'] as Lane[]).map((lane) => {
      const options = contacts.filter((c) => c.lane === lane); const contact = contactForLane(lane);
      const digits = contact?.phone.replace(/\D/g, '') ?? '';
      const localEntries = contact ? history[contact.id] ?? [] : [];
      const transcriptEntries: Entry[] = (transcripts[digits] ?? []).map((message) => {
        const type = message.typeOfMessage ?? '';
        const name = message.name ?? '';
        const isInbound =
          type.endsWith('_in') ||
          name === 'candidateMessage' ||
          name === 'WhatsApp agent in';
        const isCalendar = type === 'calendar_out' || name === 'Calendar';
        const isEmail = type === 'email_out' || name === 'Email';
        return {
          from: isInbound ? lane : 'Agent',
          text: message.message ?? '',
          time: formatTime(message.createdAt),
          channel: isCalendar ? 'Calendar' : isEmail ? 'Email' : 'WhatsApp simulation',
        };
      });
      const transcriptTexts = new Set(transcriptEntries.map((entry) => entry.text));
      const merged = [...transcriptEntries, ...localEntries.filter((entry) => !transcriptTexts.has(entry.text))];
      return <Card key={lane}><CardHead><HeadLine><span>{lane} lane · you are the contact</span><Badge>WhatsApp · simulated</Badge></HeadLine><Select value={contact?.id ?? ''} aria-label={`${lane} contact`} onChange={(e) => setSelected({...selected,[lane]:e.target.value})}><option value="">{lane==='Client'?'No client contacts':'No seeded contacts'}</option>{lane==='Client' ? [...new Set(options.map(c=>c.org))].map(org=><optgroup key={org} label={org}>{options.filter(c=>c.org===org).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>) : options.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</Select><Small>{contact ? `${contact.org}${contact.phone ? ` · ${contact.phone}` : ''}` : (lane==='Candidate' && data.candidatesLoading ? 'Loading candidates…' : 'No matching workspace records')}</Small><div style={{display:'flex',gap:8}}><Button title="Refresh transcript" variant="secondary" size="small" disabled={!contact || !contact.phone} onClick={()=>{if(contact?.phone)void fetchTranscript(contact.phone);}}/><Button title="Reset chat" variant="secondary" size="small" disabled={!contact} onClick={()=>void resetLane(lane)}/></div></CardHead><Transcript>{contact && merged.map((entry,index)=><Bubble key={`${contact.id}-${index}`} $mine={entry.from===lane}>{entry.text}<Meta>{entry.from} · {entry.time} · {entry.channel}</Meta></Bubble>)}{!contact&&<Small>Select a contact to load its CRM conversation.</Small>}</Transcript><Composer><Input aria-label={`${lane} inbound WhatsApp message`} placeholder={contact ? `Write a WhatsApp message as ${contact.name}…` : 'Select a CRM contact first'} value={drafts[lane]} disabled={!contact || !contact.phone} onChange={e=>setDrafts({...drafts,[lane]:e.target.value})} onKeyDown={e=>{if(e.key==='Enter')void send(lane);}}/><Button title="Send WhatsApp inbound & run agent" size="small" disabled={!contact || !contact.phone} onClick={()=>void send(lane)}/></Composer></Card>;
    })}</Grid>
    <Lower>
      <Panel>
        <HeadLine>Send as phone number <Badge>System decides lane</Badge></HeadLine>
        <Small>Enter any phone number and text. The system routes it to the candidate, client or recruiter lane based on how the number is tied up in the workspace, or to lead intake (signup link) for an unknown number.</Small>
        <div style={{display:'flex',gap:8,marginTop:10}}>
          <Input aria-label="Send as phone number" placeholder="+91 98411 93769" value={manualPhone} onChange={(e)=>setManualPhone(e.target.value)} />
          <Input aria-label="Message to send" placeholder="Type a message…" value={manualMessage} onChange={(e)=>setManualMessage(e.target.value)} onKeyDown={(e)=>{if(e.key==='Enter')void sendManual();}} />
          <Button title={manualBusy ? 'Sending…' : 'Send'} size="small" disabled={manualBusy || !manualPhone.trim() || !manualMessage.trim()} onClick={()=>void sendManual()} />
        </div>
        <div style={{marginTop:12}}>
          <HeadLine>Unclassified numbers <Small>Not tied to a workspace yet</Small></HeadLine>
          {leads.length === 0 && <Small>No unclassified numbers yet.</Small>}
          {leads.map((lead) => (
            <LeadRow key={lead.id} onClick={() => { setManualPhone(lead.phoneE164); void fetchTranscript(lead.phoneE164); }}>
              <span>{lead.phoneE164}</span>
              <span>{lead.lane ?? 'unclassified'} · {lead.stage}</span>
            </LeadRow>
          ))}
        </div>
      </Panel>
      <Panel><HeadLine>Scenario library <Small>8 saved scenarios · sourcing uses replay fixtures by default</Small></HeadLine><ScenarioList>{scenarios.map((item)=><Scenario key={item.id} $active={scenarioId===item.id} onClick={()=>setScenarioId(item.id)}><strong>{item.name}</strong><Small>{item.lane} · Expected: {item.expected}</Small></Scenario>)}</ScenarioList><div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginTop:12}}><Small>Run sends a simulated WhatsApp inbound for the selected contact.</Small><Button title="Run scenario" size="small" onClick={runScenario}/></div></Panel>
    </Lower>
    <Panel><HeadLine>Run review <Badge>CRM linked</Badge></HeadLine><Small>Selected scenario · {scenario.name}</Small><Result><span>Expected agent behavior</span><span>{scenario.expected}</span></Result><Result><span>Transcript and CRM messages</span><span>Shown in the lane above</span></Result><Result><span>Message routing</span><span>WhatsApp webhook dispatcher</span></Result><Result><span>Provider delivery</span><span>Captured in simulator mode</span></Result><label style={{fontSize:12}}>Human rubric rating <Select aria-label="Human rubric rating" value={ratings[scenario.id]??''} onChange={e=>setRatings({...ratings,[scenario.id]:e.target.value})}><option value="">Rate this run</option><option>Pass</option><option>Needs review</option><option>Fail</option></Select></label><div style={{marginTop:10}}><Input aria-label="Failure tags" placeholder="Failure tags (comma separated)" /></div>{recipient?.phone&&<div style={{marginTop:12}}><Button title={`Preview outbound WhatsApp approval · ${recipient.phone}`} variant="secondary" size="small" onClick={()=>setApproval({contact:recipient,message:scenario.message})}/></div>}</Panel>
    </Shell></PageBody>{approval&&<Overlay><Dialog><h2 style={{margin:'0 0 8px'}}>WhatsApp approval preview</h2><Small>The recipient is checked against the configured test contacts. Provider delivery is unavailable until a server send endpoint is connected.</Small><Result><span>Recipient</span><strong>{approval.contact.name} · {approval.contact.phone}</strong></Result><Textarea value={approval.message} onChange={e=>setApproval({...approval,message:e.target.value})}/><div style={{display:'flex',justifyContent:'flex-end',gap:8}}><Button title="Close" variant="secondary" onClick={()=>setApproval(null)}/><Button title="Record preview only" onClick={approveSend}/></div></Dialog></Overlay>}</PageContainer>;
};
