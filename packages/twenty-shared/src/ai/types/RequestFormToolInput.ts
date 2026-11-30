// Mirrors a workflow form field, so a form the agent asks for can be filled
// with the same inputs a workflow form step uses
export type RequestFormFieldType =
  | 'TEXT'
  | 'NUMBER'
  | 'DATE'
  | 'BOOLEAN'
  | 'SELECT'
  | 'MULTI_SELECT'
  | 'RECORD';

export type RequestFormField = {
  name: string;
  label: string;
  type: RequestFormFieldType;
  placeholder?: string;
  settings?: Record<string, unknown>;
};

export type RequestFormToolInput = {
  fields: RequestFormField[];
};
