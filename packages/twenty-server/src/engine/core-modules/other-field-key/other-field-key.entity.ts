import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

import { type OtherFieldKeyScope } from 'src/engine/core-modules/other-field-key/types/other-field-key.types';

// One fact a workspace stores in a JSON bag (otherFields) for people or
// companies. Every writer resolves its key through this registry, so a fact
// asked for again under a new spelling reuses its column instead of adding one.
@Entity({ name: 'otherFieldKey', schema: 'core' })
@Index(
  'IDX_OTHER_FIELD_KEY_WORKSPACE_SCOPE_KEY_UNIQUE',
  ['workspaceId', 'scope', 'key'],
  { unique: true },
)
export class OtherFieldKeyEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  workspaceId: string;

  @Column({ type: 'varchar' })
  scope: OtherFieldKeyScope;

  // camelCase, as toCanonicalOtherFieldsKey gives it
  @Column({ type: 'varchar' })
  key: string;

  @Column({ type: 'varchar', nullable: true })
  label: string | null;

  // What the value means; the resolver compares facts by this, not by name
  @Column({ type: 'text', nullable: true })
  description: string | null;

  // boolean | enum | text | number | integer, when the writer knows it
  @Column({ type: 'varchar', nullable: true })
  type: string | null;

  // Other spellings that were folded into this key
  @Column({ type: 'jsonb', default: [] })
  aliases: string[];

  // Who first wrote it: ai_column | fitment | upload | observed
  @Column({ type: 'varchar' })
  source: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
