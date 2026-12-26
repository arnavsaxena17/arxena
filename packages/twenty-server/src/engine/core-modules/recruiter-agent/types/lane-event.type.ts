// One thing that happened in a candidate or client chat, for the main agent.
// It is a plain sentence with the record ids in it: what it means and what to
// do about it is the agent's call.
export type LaneEvent = {
  // The same id twice is the same fact, reported once
  id: string;
  text: string;
  // A consequence of something the agent or recruiter just did. It is written
  // into the thread but does not wake the agent, which would answer itself.
  isQuiet?: boolean;
};
