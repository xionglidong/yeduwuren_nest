import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import type { CreateSchoolCorrectionDto } from './school-correction.controller';

function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

@Injectable()
export class SchoolCorrectionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async submit(dto: CreateSchoolCorrectionDto) {
    if (!isCalendarDate(dto.startDate) || !isCalendarDate(dto.endDate) || dto.startDate > dto.endDate) {
      throw new BadRequestException('请选择有效的习题完成日期范围');
    }
    const details = dto.details.trim();
    if (!details) throw new BadRequestException('请填写错题题号及错误原因');

    const uploadPrefix = '/' + this.config.get<string>('app.uploadDir', 'uploads') + '/';
    if (!dto.images.every(url => url.startsWith(uploadPrefix) &&
      /^img_\d+_\d+\.(?:jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i.test(url.slice(uploadPrefix.length)))) {
      throw new BadRequestException('请重新上传图片');
    }
    const student = await this.prisma.student.findUnique({ where: { id: dto.studentId } });
    if (!student || student.name !== dto.studentName) {
      throw new NotFoundException('学生姓名与学号不匹配');
    }

    const { id, studentId, startDate, endDate, points } = dto;
    try {
      await this.prisma.$transaction([
        this.prisma.schoolCorrection.create({
          data: { id, studentId, startDate, endDate, details, images: JSON.stringify(dto.images), points },
        }),
        this.prisma.student.update({
          where: { id: studentId },
          data: { points: { increment: points }, lastUpdate: new Date().toLocaleString() },
        }),
      ]);
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
      const existing = await this.prisma.schoolCorrection.findUnique({ where: { id } });
      if (existing?.studentId !== studentId) throw new ConflictException('提交编号已使用，请重新打开表单');
    }

    const [record, balance] = await this.prisma.$transaction([
      this.prisma.schoolCorrection.findUniqueOrThrow({ where: { id }, select: { points: true } }),
      this.prisma.student.findUniqueOrThrow({ where: { id: studentId }, select: { points: true } }),
    ]);
    const pointsRank = 1 + await this.prisma.student.count({ where: { points: { gt: balance.points } } });
    return { awardedPoints: record.points, studentPoints: balance.points, pointsRank };
  }

  async list(studentId: string | undefined, page: number, submittedFrom?: string, submittedBefore?: string) {
    const pageSize = 20;
    const skip = (page - 1) * pageSize;
    if (!Number.isSafeInteger(skip) || skip < 0) throw new BadRequestException('页码无效');

    let createdAt: Prisma.DateTimeFilter | undefined;
    if (submittedFrom !== undefined || submittedBefore !== undefined) {
      if (typeof submittedFrom !== 'string' || typeof submittedBefore !== 'string') {
        throw new BadRequestException('提交日期范围无效');
      }
      const from = new Date(submittedFrom);
      const before = new Date(submittedBefore);
      if (!Number.isFinite(from.getTime()) || !Number.isFinite(before.getTime()) || from >= before) {
        throw new BadRequestException('提交日期范围无效');
      }
      createdAt = { gte: from, lt: before };
    }

    const records = await this.prisma.schoolCorrection.findMany({
      where: { studentId, createdAt },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip,
      take: pageSize + 1,
      include: { student: { select: { name: true } } },
    });
    return {
      records: records.slice(0, pageSize).map(({ images, ...record }) => ({
        ...record,
        images: JSON.parse(images) as string[],
      })),
      hasNextPage: records.length > pageSize,
    };
  }

  async updatePoints(id: string, points: number) {
    return this.prisma.$transaction(async tx => {
      const record = await tx.schoolCorrection.findUnique({ where: { id } });
      if (!record) throw new NotFoundException('找不到该错题记录');

      const difference = points - record.points;
      if (difference) await tx.schoolCorrection.update({ where: { id }, data: { points } });
      const student = difference
        ? await tx.student.update({
            where: { id: record.studentId },
            data: { points: { increment: difference }, lastUpdate: new Date().toLocaleString() },
          })
        : await tx.student.findUniqueOrThrow({ where: { id: record.studentId } });
      return { points, studentId: student.id, studentPoints: student.points, lastUpdate: student.lastUpdate };
    });
  }
}
