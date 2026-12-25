import { Module } from '@nestjs/common';
import { StorageModule } from '../storage/storage.module.js';
import {
  ClamAvFileScanner,
  ConfiguredFileScanner,
  FILE_SCANNER,
  NoopFileScanner,
} from './file-scanner.js';

@Module({
  imports: [StorageModule],
  providers: [
    ClamAvFileScanner,
    NoopFileScanner,
    ConfiguredFileScanner,
    { provide: FILE_SCANNER, useExisting: ConfiguredFileScanner },
  ],
  exports: [FILE_SCANNER],
})
export class FileScannerModule {}
