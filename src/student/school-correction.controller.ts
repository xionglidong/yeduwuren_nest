import { Body, Controller, DefaultValuePipe, Get, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import { IsArray, IsInt, IsString, Matches, Max, MaxLength, Min, ArrayNotEmpty } from 'class-validator';
import { SchoolCorrectionService } from './school-correction.service';

class SchoolCorrectionPointsDto {
  @IsInt({ message: '改错积分必须为整数' })
  @Min(1, { message: '改错积分至少为 1 分' })
  @Max(100, { message: '改错积分最多为 100 分' })
  points!: number;
}

export class CreateSchoolCorrectionDto extends SchoolCorrectionPointsDto {
  @Matches(/^[0-9a-f]{32}$/)
  id!: string;

  @IsString()
  studentId!: string;

  @IsString()
  studentName!: string;

  @IsString()
  startDate!: string;

  @IsString()
  endDate!: string;

  @IsString()
  @MaxLength(5000)
  details!: string;

  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  images!: string[];
}

@Controller('api/v1/school-corrections')
export class SchoolCorrectionController {
  constructor(private readonly corrections: SchoolCorrectionService) {}

  @Post()
  submit(@Body() dto: CreateSchoolCorrectionDto) {
    return this.corrections.submit(dto);
  }

  @Get()
  list(
    @Query('studentId') studentId: string | undefined,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number,
    @Query('submittedFrom') submittedFrom?: string,
    @Query('submittedBefore') submittedBefore?: string,
  ) {
    return this.corrections.list(studentId, page, submittedFrom, submittedBefore);
  }

  @Patch(':id/points')
  updatePoints(@Param('id') id: string, @Body() dto: SchoolCorrectionPointsDto) {
    return this.corrections.updatePoints(id, dto.points);
  }
}
