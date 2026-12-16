export type BrowsingContextType =
  | {
      type: 'recordPage';
      objectNameSingular: string;
      recordId: string;
      pageLayoutId?: string;
      activeTabId?: string | null;
    }
  | {
      type: 'listView';
      objectNameSingular: string;
      viewId: string;
      viewName: string;
      filterDescriptions: string[];
    }
  | {
      type: 'outreachCommand';
      projectId: string | null;
      projectName: string | null;
      outreachWorkflowId: string | null;
      outreachSendMode: string;
      phase: string | null;
      activeTab?: string | null;
      selectedCompanyId: string | null;
      selectedPersonId: string | null;
      selectedPersonIds?: string[];
      selectedCandidateIds?: string[];
      icpName: string | null;
      icpSpecSummary: string | null;
      linkedinConnected: boolean;
      gmailConnected: boolean;
      whatsappConnected: boolean;
    }
  | {
      type: 'orgChart';
      companyId: string | null;
      companyName: string | null;
      country: string | null;
      functionRoot: string | null;
      titleQuery: string | null;
      searchTerm: string | null;
    }
  // Not a page the user is looking at: this marks the transport. It rides in
  // browsingContext because that value is already persisted on the thread and
  // replayed on every resumed turn, which is what keeps the channel sticky.
  | {
      type: 'whatsapp';
      // Which lane the WhatsApp turn belongs to. Absent means the recruiter
      // Ask-AI lane, so existing threads keep their behaviour.
      lane?: 'recruiter' | 'client';
      clientContactId?: string | null;
      // Simulator mode: the lab is the transport, so outbound is captured and
      // the phone is the lab contact rather than a bound userWorkspace number.
      simulation?: boolean;
      phone?: string | null;
    };
