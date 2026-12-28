import { BadRequestException, Body, Controller, Delete, Get, Param, Patch, Post, Query, Res } from '@nestjs/common';
import { Response } from 'express';
import { WrongPdfService } from './wrong-pdf.service';

@Controller('api/v1/wrong-pdfs')
export class WrongPdfController {
  constructor(private readonly pdf: WrongPdfService) {}

  @Post()
  create(@Body() body: Record<string, unknown>) {
    return this.pdf.createManual(body.source, body.studentId, body.questions, body.filename);
  }

  @Get()
  list(@Query('studentId') studentId?: string, @Query('page') page = '1',
       @Query('from') from?: string, @Query('to') to?: string, @Query('status') status?: string) {
    if (studentId !== undefined && (typeof studentId !== 'string' || !studentId.trim())) {
      throw new BadRequestException('缺少学号');
    }
    return this.pdf.list(studentId, Number(page), { from, to, status });
  }

  @Get(':id/file')
  async file(@Param('id') id: string, @Query('studentId') studentId: string | undefined, @Res() res: Response) {
    const { file, filename } = await this.pdf.file(id, studentId);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Disposition', "inline; filename*=UTF-8''" + encodeURIComponent(filename));
    res.sendFile(file);
  }

  @Post(':id/answers')
  answer(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.pdf.answer(id, body);
  }

  @Post(':id/regenerate')
  regenerate(@Param('id') id: string, @Body() body: Record<string, unknown>) {
    return this.pdf.regenerate(id, body.questions, body.filename);
  }

  @Patch(':id/filename')
  rename(@Param('id') id: string, @Body('filename') filename: unknown) {
    return this.pdf.rename(id, filename);
  }

  @Patch(':id')
  visibility(@Param('id') id: string, @Body('hidden') hidden: unknown) {
    if (typeof hidden !== 'boolean') throw new BadRequestException('请选择显示或隐藏');
    return this.pdf.visibility(id, hidden);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.pdf.remove(id);
  }
}
