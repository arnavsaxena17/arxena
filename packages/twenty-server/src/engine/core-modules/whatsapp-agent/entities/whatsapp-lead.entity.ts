import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

// An unknown WhatsApp number that has written in but is not yet tied to a
// workspace. Lead intake runs before signup, so the state cannot live in a
// workspace schema: there is no workspace yet. It lives in core until the
// phone is bound to a userWorkspace, at which point workspaceId is stamped.
@Entity({ name: 'whatsappLead', schema: 'core' })
@Index('IDX_WHATSAPP_LEAD_PHONE_E164', ['phoneE164'], { unique: true })
@Index('IDX_WHATSAPP_LEAD_WORKSPACE_ID', ['workspaceId'])
export class WhatsappLeadEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar' })
  phoneE164: string;

  // 'candidate' | 'client' once classified, null while still choosing
  @Column({ type: 'varchar', nullable: true })
  lane: string | null;

  // 'choose_lane' | 'candidate_cv' | 'client_details' | 'ready'
  @Column({ type: 'varchar', default: 'choose_lane' })
  stage: string;

  @Column({ type: 'text', nullable: true })
  details: string | null;

  @Column({ type: 'varchar', nullable: true })
  filename: string | null;

  @Column({ type: 'varchar', nullable: true })
  mimeType: string | null;

  // Temporary CV/JD bytes until signup hands them into a workspace file.
  @Column({ type: 'text', nullable: true })
  fileBase64: string | null;

  // Set when the phone is bound to a workspace/userWorkspace.
  @Column({ type: 'uuid', nullable: true })
  workspaceId: string | null;

  @Column({ type: 'uuid', nullable: true })
  userWorkspaceId: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
