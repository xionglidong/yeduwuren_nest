import { Module } from '@nestjs/common';
import { StudentController } from './student.controller';
import { StudentService } from './student.service';
import { StudentRepository } from './student.repository';
import { PredictionModule } from '../prediction/prediction.module';
import { SchoolCorrectionController } from './school-correction.controller';
import { SchoolCorrectionService } from './school-correction.service';

@Module({
  imports: [PredictionModule],
  controllers: [StudentController, SchoolCorrectionController],
  providers: [StudentService, StudentRepository, SchoolCorrectionService],
  exports: [StudentService, StudentRepository],
})
export class StudentModule {}
