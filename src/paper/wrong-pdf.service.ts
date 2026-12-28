import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Paper, Prisma, StudentAnswer, WrongPdf } from '@prisma/client';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { promisify } from 'node:util';
import { PrismaService } from '../database/prisma.service';

const run = promisify(execFile);
const nameKey = (value: string) => value.normalize('NFC').toLowerCase();

type PdfInfo = Pick<WrongPdf, 'paperId' | 'studentId' | 'studentName' | 'source' | 'filename' | 'submittedAt'>;
type ListFilter = { from?: string; to?: string; status?: string };

function startOfDay(date: string) {
  const day = new Date(date + 'T00:00:00');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(day.getTime()) ||
      day.getDate() !== Number(date.slice(-2))) throw new BadRequestException('日期无效');
  return day;
}

function pdfFilename(value: unknown) {
  if (typeof value !== 'string') throw new BadRequestException('请输入文件名');
  const base = value.normalize('NFC').trim().replace(/\.pdf$/i, '').trim();
  if (!base || base.startsWith('.') || base.endsWith('.') || /[\x00-\x1f/\\:*?"<>|]/.test(base)) {
    throw new BadRequestException('请输入有效文件名，不能含路径或特殊字符');
  }
  if (Buffer.byteLength(base + '.pdf') > 255) throw new BadRequestException('文件名过长，请缩短后重试');
  return base + '.pdf';
}

function studentSuffix(studentId: string) {
  return studentId.normalize('NFC').replace(/[\x00-\x1f/\\:*?"<>|]/g, '_') + '.pdf';
}

function automaticFilename(source: string, studentId: string, serial = '') {
  const suffix = serial + studentSuffix(studentId);
  let stem = source.normalize('NFC').replace(/\.pdf$/i, '').trim();
  // 文件名超长时优先保留完整学号和重名序号。
  while (stem && Buffer.byteLength(stem + suffix) > 255) {
    stem = Array.from(stem).slice(0, -1).join('');
  }
  return stem + suffix;
}

function studentListFilename(row: WrongPdf) {
  const { paperId, filename, source, studentId } = row;
  const suffix = studentSuffix(studentId);
  if (paperId.startsWith('manual:') || !filename.endsWith(suffix)) return filename;
  const stem = filename.slice(0, -suffix.length);
  const serial = stem.match(/（\d+）$/)?.[0];
  // 只隐藏自动追加的学号，保留原卷自带的数字以及教师自定义的文件名。
  if (filename === automaticFilename(source, studentId) ||
      (serial && filename === automaticFilename(source, studentId, serial))) {
    return stem + '.pdf';
  }
  return filename;
}

@Injectable()
export class WrongPdfService implements OnModuleInit {
  private readonly root: string;
  private readonly logger = new Logger(WrongPdfService.name);

  constructor(private readonly db: PrismaService, private readonly config: ConfigService) {
    this.root = path.resolve(config.get<string>('app.wrongPdfDir', 'wrongpdf'));
  }

  // 旧记录的 folder 为 UUID，新文件直接放在根目录，folder 留空。
  private filePath(row: Pick<WrongPdf, 'folder' | 'filename'>) {
    if ((row.folder && !/^[a-f0-9-]{36}$/i.test(row.folder)) || !/^[^/\\\x00]+\.pdf$/i.test(row.filename)) {
      throw new BadRequestException('错题 PDF 路径无效');
    }
    return path.join(this.root, row.folder, row.filename);
  }

  async onModuleInit() {
    await fs.mkdir(this.root, { recursive: true });
    const legacy = await this.db.wrongPdf.findMany({
      where: { folder: { not: '' } }, orderBy: [{ submittedAt: 'asc' }, { id: 'asc' }],
    });
    for (const row of legacy) {
      try {
        await this.publish(row, row, undefined, true);
      } catch (error) {
        // 单个旧文件缺失时保留原记录，不影响其他文件和系统启动。
        this.logger.warn(`错题 PDF ${row.id} 未迁移: ${error}`);
      }
    }
  }

  async list(studentId: string | undefined, page: number, filters: ListFilter = {}) {
    const take = 10;
    if (!Number.isSafeInteger(page) || page < 1 || page > 10000000) throw new BadRequestException('页码无效');
    const where: Prisma.WrongPdfWhereInput = {};
    if (studentId !== undefined) {
      where.studentId = studentId;
      where.hidden = false;
    } else {
      const { from, to, status } = filters;
      if (from || to) {
        const gte = from ? startOfDay(from) : undefined;
        const lt = to ? startOfDay(to) : undefined;
        if (gte && lt && gte > lt) throw new BadRequestException('开始日期不能晚于结束日期');
        if (lt) lt.setDate(lt.getDate() + 1);
        where.submittedAt = { gte, lt };
      }
      if (status === 'hidden') where.hidden = true;
      else if (status === 'pending' || status === 'answered') {
        where.hidden = false;
        where.answeredAt = status === 'pending' ? null : { not: null };
      } else if (status) throw new BadRequestException('清单状态无效');
    }
    const [total, records] = await this.db.$transaction([
      this.db.wrongPdf.count({ where }),
      this.db.wrongPdf.findMany({ where, orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * take, take }),
    ]);
    return { total, pages: Math.ceil(total / take), records: records.map(row => ({
      id: row.id, filename: studentId === undefined ? row.filename : studentListFilename(row), revision: row.revision,
      status: row.answeredAt ? '已改错' : '待改错',
      ...(studentId === undefined ? {
        studentName: row.studentName, studentId: row.studentId, hidden: row.hidden,
        manual: row.paperId.startsWith('manual:'),
        submittedAt: row.submittedAt, questions: row.questions, images: JSON.parse(row.images),
      } : {}),
    })) };
  }

  private async get(id: string) {
    const row = await this.db.wrongPdf.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('找不到历史错题');
    return row;
  }

  async file(id: string, studentId?: string) {
    const row = await this.get(id);
    if (studentId !== undefined && (studentId !== row.studentId || row.hidden)) throw new NotFoundException();
    const file = this.filePath(row);
    await fs.access(file).catch(() => { throw new NotFoundException('文件缺失，请联系教师重新生成'); });
    return { file, filename: row.filename };
  }

  async answer(id: string, body: Record<string, unknown>) {
    const { images, studentId, revision } = body;
    const prefix = '/' + this.config.get('app.uploadDir', 'uploads') + '/';
    if (typeof studentId !== 'string' || typeof revision !== 'number' ||
      !Array.isArray(images) || !images.length || !images.every(url => typeof url === 'string' &&
        url.startsWith(prefix) && /^img_\d+_\d+\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i.test(url.slice(prefix.length)))) {
      throw new BadRequestException('请上传有效的作答图片');
    }
    await Promise.all(images.map(url => fs.access(path.resolve(url.slice(1))))).catch(() => {
      throw new BadRequestException('图片不存在，请重新上传');
    });
    const result = await this.db.wrongPdf.updateMany({
      where: { id, studentId, revision, hidden: false, answeredAt: null },
      data: { images: JSON.stringify(images), answeredAt: new Date() },
    });
    if (!result.count) throw new ConflictException('清单已更新或已提交，请刷新列表');
    return { success: true };
  }

  async visibility(id: string, hidden: boolean) {
    await this.get(id);
    return this.db.wrongPdf.update({ where: { id }, data: { hidden } });
  }

  async remove(id: string) {
    const row = await this.get(id);
    const file = this.filePath(row);
    await this.db.wrongPdf.delete({ where: { id, revision: row.revision, folder: row.folder, filename: row.filename } });
    await this.cleanup(file);
    if (row.folder) await this.removeEmptyFolder(row.folder);
    return { success: true };
  }

  private async crop(source: string, input: unknown) {
    if (!/^[^/\\\x00-\x1f]+\.pdf$/i.test(source) || source.startsWith('.')) {
      throw new BadRequestException('请从资源库选择 PDF 文件');
    }
    if (typeof input !== 'string' || input.length > 2000 || !input.trim() ||
        !input.trim().split(/[,，\s]+/).every(token => /^[1-9]\d{0,2}([-~][1-9]\d{0,2})?$/.test(token))) {
      throw new BadRequestException('请输入正整数题号，例如 1, 3');
    }
    const pdf = path.resolve(this.config.get('app.pdfDir', 'pdf'), source);
    const stat = await fs.lstat(pdf).catch(() => null);
    if (!stat?.isFile()) throw new BadRequestException('找不到原解析 PDF，请刷新资源库后重试');
    const temp = path.join(this.root, `.${randomUUID()}.tmp`);
    try {
      const { stdout } = await run(process.execPath, [
        path.resolve('scripts/crop-wrong.mjs'), pdf, temp, input,
      ], { timeout: 90000 });
      const result = JSON.parse(stdout.trim().split('\n').pop()!);
      if (result.error) throw new BadRequestException(result.error);
      return { temp, questions: result.numbers.join(', ') as string };
    } catch (error) {
      await this.cleanup(temp);
      if (error instanceof BadRequestException) throw error;
      this.logger.error(String(error));
      throw new BadRequestException('解析 PDF 剪切失败，请检查文件版式及文字层');
    }
  }

  private async availableName(tx: Prisma.TransactionClient, data: PdfInfo, old?: WrongPdf, migrating = false) {
    if (old && !old.folder && nameKey(old.filename) === nameKey(data.filename)) return data.filename;
    const rows = await tx.wrongPdf.findMany({
      where: { folder: '', ...(old ? { id: { not: old.id } } : {}) },
      select: { filename: true, studentId: true },
    });
    const used = new Set(rows.map(row => nameKey(row.filename)));
    for (const name of await fs.readdir(this.root)) used.add(nameKey(name));
    if (!used.has(nameKey(data.filename))) return data.filename;
    const automatic = !old && !data.paperId.startsWith('manual:');
    if (!automatic && !migrating && rows.some(row => row.studentId === data.studentId &&
        nameKey(row.filename) === nameKey(data.filename))) {
      throw new ConflictException('该学生已有同名错题 PDF，请更换文件名');
    }
    let stem = data.filename.slice(0, -4);
    for (let i = 2; ; i++) {
      const serial = `（${i}）`;
      while (stem && Buffer.byteLength(stem + serial + '.pdf') > 255) stem = Array.from(stem).slice(0, -1).join('');
      const candidate = automatic ? automaticFilename(data.source, data.studentId, serial) : stem + serial + '.pdf';
      if (!used.has(nameKey(candidate))) return candidate;
    }
  }

  private async save(data: PdfInfo, input: unknown, old?: WrongPdf) {
    await fs.mkdir(this.root, { recursive: true });
    if (old || data.paperId.startsWith('manual:')) await this.availableName(this.db, data, old);
    const cropped = await this.crop(data.source, input);
    try {
      return await this.publish(data, old, cropped);
    } finally {
      await this.cleanup(cropped.temp);
    }
  }

  // 用同一目录中的临时文件生成。迁移和改名直接复用原 PDF，无需重新剪切。
  private async publish(data: PdfInfo, old?: WrongPdf, cropped?: { temp: string; questions: string }, migrating = false) {
    const original = old && this.filePath(old);
    let backup: string | undefined;
    let installed: string | undefined;
    try {
      const row = await this.db.$transaction(async tx => {
        const filename = await this.availableName(tx, data, old, migrating);
        const target = this.filePath({ folder: '', filename });
        const saved = old
          ? await tx.wrongPdf.update({
              where: { id: old.id, revision: old.revision, folder: old.folder, filename: old.filename },
              data: { folder: '', filename, ...(cropped ? {
                questions: cropped.questions, edited: true, revision: { increment: 1 }, answeredAt: null,
              } : {}) },
            })
          : await tx.wrongPdf.create({ data: { ...data, folder: '', filename, questions: cropped!.questions } });

        // 原名重新生成时先保留旧文件，再原子替换，避免查看时短暂找不到文件。
        if (original && nameKey(original) === nameKey(target)) {
          const previous = path.join(this.root, `.${randomUUID()}.bak`);
          try {
            if (original === target) await fs.link(original, previous);
            else await fs.rename(original, previous); // 仅调整大小写时兼容不区分大小写的文件系统
            backup = previous;
          } catch (error) {
            if (!cropped || (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
          }
        }
        if (cropped && backup && original === target) await fs.rename(cropped.temp, target);
        else await fs.link(cropped?.temp ?? backup ?? original!, target); // 新路径已存在时禁止覆盖
        installed = target;
        return saved;
      });
      if (backup) await this.cleanup(backup);
      else if (original && original !== installed) await this.cleanup(original);
      if (old?.folder) await this.removeEmptyFolder(old.folder);
      return { id: row.id, filename: row.filename, questions: row.questions };
    } catch (error) {
      if (installed && (!backup || installed !== original)) await this.cleanup(installed);
      if (backup && original) await fs.rename(backup, original);
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw new ConflictException('清单已更新，请刷新后再试');
      }
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new ConflictException('已有同名文件，请重试');
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new NotFoundException('找不到原错题 PDF');
      throw error;
    }
  }

  async rename(id: string, value: unknown) {
    const old = await this.get(id);
    const filename = pdfFilename(value);
    if (filename === old.filename) return { id, filename };
    return this.publish({ ...old, filename }, old);
  }

  private async cleanup(file: string) {
    await fs.unlink(file).catch(error => {
      if (error.code !== 'ENOENT') this.logger.warn(String(error));
    });
  }

  private async removeEmptyFolder(folder: string) {
    await fs.rmdir(path.join(this.root, folder)).catch(error => {
      if (error.code !== 'ENOENT' && error.code !== 'ENOTEMPTY') this.logger.warn(String(error));
    });
  }

  async regenerate(id: string, input: unknown, name?: unknown) {
    const old = await this.get(id);
    const { studentId, studentName, paperId, submittedAt, source } = old;
    const filename = name === undefined ? old.filename : pdfFilename(name);
    return this.save({ studentId, studentName, paperId, submittedAt, source, filename }, input, old);
  }

  async createManual(source: unknown, studentId: unknown, questions: unknown, name?: unknown) {
    if (typeof source !== 'string' || typeof studentId !== 'string' || !studentId.trim()) {
      throw new BadRequestException('请选择 PDF 和学生');
    }
    // 资源库中的 PDF 不一定绑定套题。手动新增独立保存，不占用首次交卷的记录。
    return this.createForStudent(source, studentId, questions, 'manual:' + randomUUID(), new Date(), name);
  }

  private async createForStudent(source: string, studentId: string, questions: unknown, paperId: string, submittedAt: Date, name?: unknown) {
    const student = await this.db.student.findUnique({ where: { id: studentId }, select: { name: true } });
    if (!student) throw new NotFoundException('学生不存在，请重新选择');
    const studentName = student.name;
    const filename = paperId.startsWith('manual:')
      ? pdfFilename(name === undefined ? source : name)
      : pdfFilename(automaticFilename(source, studentId));
    return this.save({ studentId, studentName, paperId, submittedAt, source, filename }, questions);
  }

  // Keep concurrent class submissions from starting an unbounded number of PDF processes.
  private readonly lanes = [Promise.resolve(), Promise.resolve()];

  async onSubmission(paper: Paper, submission: StudentAnswer, submittedAt: Date) {
    if (!submission.isFirstSubmission || !paper.options?.includes('pdfFile')) return;
    const key = submission.studentId + submission.paperId;
    const lane = Array.from(key).reduce((sum, c) => sum + c.charCodeAt(0), 0) % this.lanes.length;
    const job = this.lanes[lane].then(() => this.generate(paper, submission, submittedAt));
    this.lanes[lane] = job.catch(() => {});
    return job;
  }

  private async generate(paper: Paper, submission: StudentAnswer, submittedAt: Date) {
    const options = JSON.parse(paper.options || '{}');
    const source = String(options.pdfFile || '').trim().replace(/^\/?pdf\//, '');
    if (!/^[^/\\\x00-\x1f]+\.pdf$/i.test(source)) return;
    const { studentId, paperId } = submission;
    const standard = JSON.parse(paper.answers);
    const answers = JSON.parse(submission.answers);
    const wrong: number[] = [];
    for (let i = 0; i < paper.questionCount; i++) {
      const expected = String(standard[i]?.answer ?? standard[i] ?? '').trim().toUpperCase();
      const actual = String(answers[i] ?? '').trim().toUpperCase();
      if (actual && expected && actual !== expected) wrong.push(i + 1);
    }
    const extra = JSON.parse(submission.options || '{}');
    const details = extra.fillInBlankDetails || [];
    const config = JSON.parse(paper.fillInBlankConfig || 'null') ?? options.fillInBlankConfig;
    for (let i = 0; i < (config?.length ?? options.fillInBlankCount ?? 0); i++) {
      if (extra.fillInBlankConfirmed === false || details[i] == null || details[i] === '' ||
          (Array.isArray(extra.fillInBlankAnswered) && extra.fillInBlankAnswered[i] !== true)) continue;
      const max = Number(config?.[i]?.points ?? options.fbPointsArray?.[i] ?? options.fillInBlankPoints ?? 5);
      if (typeof details[i] === 'boolean' ? !details[i] : Number(details[i] ?? 0) < max) wrong.push(paper.questionCount + i + 1);
    }
    if (!wrong.length) return;
    const old = await this.db.wrongPdf.findUnique({ where: { studentId_paperId: { studentId, paperId } } });
    if (old) return;
    await this.createForStudent(source, studentId, wrong.join(','), paperId, submittedAt);
  }
}
