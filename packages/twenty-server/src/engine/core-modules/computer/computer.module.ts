import { type DynamicModule, Global } from '@nestjs/common';

import { ComputerService } from 'src/engine/core-modules/computer/computer.service';
import { TwentyConfigModule } from 'src/engine/core-modules/twenty-config/twenty-config.module';

@Global()
export class ComputerModule {
  static forRoot(): DynamicModule {
    return {
      module: ComputerModule,
      imports: [TwentyConfigModule],
      providers: [ComputerService],
      exports: [ComputerService],
    };
  }
}
