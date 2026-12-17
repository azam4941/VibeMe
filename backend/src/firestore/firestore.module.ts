import { Global, Module } from '@nestjs/common';
import { FirestoreService } from './firestore.service';

/** Global so every feature module can inject FirestoreService without importing anything. */
@Global()
@Module({
  providers: [FirestoreService],
  exports: [FirestoreService],
})
export class FirestoreModule {}
