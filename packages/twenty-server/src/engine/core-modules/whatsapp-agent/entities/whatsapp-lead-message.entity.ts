import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

// The transcript of an unknown-number lead conversation. It lives in core
// because the lead has no workspace yet. Once a client sends a role, the rows
// move to chatMessage in the workspace.
@Entity({ name: 'whatsappLeadMessage', schema: 'core' })
@Index('IDX_WHATSAPP_LEAD_MESSAGE_LEAD_ID_CREATED_AT', ['leadId', 'createdAt'])
export class WhatsappLeadMessageEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  leadId: string;

  // 'in' from the unknown number, 'out' from the agent
  @Column({ type: 'varchar' })
  direction: string;

  @Column({ type: 'text' })
  body: string;

  @Column({ type: 'varchar', nullable: true })
  externalMessageId: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
