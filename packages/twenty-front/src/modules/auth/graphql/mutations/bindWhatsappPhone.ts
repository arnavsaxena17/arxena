import { gql } from '@apollo/client';

export const BIND_WHATSAPP_PHONE = gql`
  mutation BindWhatsappPhone($ref: String!, $sig: String!) {
    bindWhatsappPhone(ref: $ref, sig: $sig)
  }
`;
