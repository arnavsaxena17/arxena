import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

// An unknown WhatsApp number that has written in but is not yet tied to a
// workspace, so the state lives in core. workspaceId is stamped once intake has
// created the lead's records, or once the phone is bound to a userWorkspace.
@Entity({ name: 'whatsappLead', schema: 'core' })
@Index('IDX_WHATSAPP_LEAD_PHONE_E164', ['phoneE164'], { unique: true })
@Index('IDX_WHATSAPP_LEAD_WORKSPACE_ID', ['workspaceId'])
export class WhatsappLeadEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar' })
  phoneE164: string;

  // 'candidate' | 'client' once submitted, null before
  @Column({ type: 'varchar', nullable: true })
  lane: string | null;

  // 'submitted' once records exist in the workspace. Other values only mean
  // not yet; 'ready' and 'handed_off' come from the older signup flow.
  @Column({ type: 'varchar', default: 'choose_lane' })
  stage: string;

  @Column({ type: 'text', nullable: true })
  details: string | null;

  @Column({ type: 'varchar', nullable: true })
  filename: string | null;

  @Column({ type: 'varchar', nullable: true })
  mimeType: string | null;

  // Temporary CV/JD bytes until they are attached in the workspace.
  @Column({ type: 'text', nullable: true })
  fileBase64: string | null;

  // Set when intake submitted the lead, or the phone was bound.
  @Column({ type: 'uuid', nullable: true })
  workspaceId: string | null;

  @Column({ type: 'uuid', nullable: true })
  userWorkspaceId: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
