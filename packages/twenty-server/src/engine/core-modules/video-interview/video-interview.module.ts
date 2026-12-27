import { Module } from '@nestjs/common';

// import { NestjsFormDataModule } from 'nestjs-form-data';
import { MulterModule } from '@nestjs/platform-express';
import { MeteredLlmModule } from 'src/engine/core-modules/metered-llm/metered-llm.module';
import { AuthModule } from 'src/engine/core-modules/auth/auth.module';
import { TranscriptionService } from 'src/engine/core-modules/video-interview/transcription.service';
import { VideoInterviewController } from 'src/engine/core-modules/video-interview/video-interview.controller';
import { GraphQLExecutionModule } from '../graphql/graphql-execution.module';
import { WorkspaceModificationsModule } from '../workspace-modifications/workspace-modifications.module';

@Module({
  imports: [
    AuthModule,
    MulterModule.register({
      dest: './uploads',
    }),
    MeteredLlmModule,
    WorkspaceModificationsModule,
    GraphQLExecutionModule,
  ],
  controllers: [VideoInterviewController],
  providers: [TranscriptionService],
  exports: [],
})
export class VideoInterviewModule {}
