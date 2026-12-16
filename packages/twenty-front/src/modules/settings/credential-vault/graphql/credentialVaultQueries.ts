import { gql } from '@apollo/client';

export const GET_CREDENTIAL_VAULT_ENTRIES = gql`
  query CredentialVaultEntries {
    credentialVaultEntries {
      id
      service
      label
      accountIdentifier
      kind
      status
      lastUsedAt
      lastValidatedAt
      expiresAt
      createdAt
      updatedAt
      isShared
    }
  }
`;

export const DELETE_CREDENTIAL_VAULT_ENTRY = gql`
  mutation DeleteCredentialVaultEntry($credentialId: String!) {
    deleteCredentialVaultEntry(credentialId: $credentialId)
  }
`;

export const CREATE_CREDENTIAL_VAULT_REQUEST = gql`
  mutation CreateCredentialVaultRequest(
    $input: CreateCredentialVaultRequestInput!
  ) {
    createCredentialVaultRequest(input: $input) {
      requestId
      url
      expiresAt
    }
  }
`;
