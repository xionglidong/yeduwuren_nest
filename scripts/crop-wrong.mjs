import { buildQuestionIndex, generateNewPdf, parseQuestionInput } from './generate_question_pdf.mjs';

const [source, output, input] = process.argv.slice(2);
const numbers = parseQuestionInput(input);
const index = await buildQuestionIndex(source);
const missing = numbers.filter(n => !index.questions[n]?.question.length);
if (missing.length) {
  console.log(JSON.stringify({ error: '解析 PDF 未识别题号 ' + missing.join('、') }));
} else {
  await generateNewPdf(source, index, numbers, output, { includeAnswers: process.argv.includes('--answers') });
  console.log(JSON.stringify({ numbers }));
}
