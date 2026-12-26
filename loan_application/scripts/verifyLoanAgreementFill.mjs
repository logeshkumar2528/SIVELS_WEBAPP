import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { fillLoanAgreementDocx } from './fillLoanAgreement.mjs';

const root = path.resolve('Business_Modules/operations_module/src/assets/loan-agreements');
const fields = JSON.parse(fs.readFileSync(path.join(os.tmpdir(), 'loan-agreements', 'fields.json'), 'utf8'));
const outDir = path.join(os.tmpdir(), 'loan-agreements', 'verify');
fs.mkdirSync(outDir, { recursive: true });

function extractText(docxPath) {
  const work = `${docxPath}-xml`;
  fs.rmSync(work, { recursive: true, force: true });
  fs.mkdirSync(work, { recursive: true });
  const zipPath = `${work}.zip`;
  fs.copyFileSync(docxPath, zipPath);
  execFileSync('powershell.exe', ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${zipPath}' -DestinationPath '${work}' -Force`], { stdio: 'pipe' });
  const xml = fs.readFileSync(path.join(work, 'word', 'document.xml'), 'utf8');
  return [...xml.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map((match) => match[1]).join('');
}

for (const kind of ['unsecured', 'secured']) {
  const output = path.join(outDir, `${kind}.docx`);
  fillLoanAgreementDocx({
    templatePath: path.join(root, `${kind}-agreement.docx`),
    fields,
    outputDocxPath: output,
  });
  const text = extractText(output);
  const checks = [
    'LA-110',
    '5,00,000',
    'Five Lakh',
    'Test Borrower',
    'Non-Perming',
    'Business',
    '☑',
    'Kumar',
    '12 Test Street',
    'In 1 instalment',
    '24 months',
    '5 day',
  ];
  if (kind === 'secured') checks.push('Plot 12', 'N');
  console.log(`==== ${kind} ====`);
  checks.forEach((item) => console.log(`${text.includes(item) ? 'FOUND' : 'MISSING'} ${item}`));
  const sumIdx = text.indexOf('the sum of Rs.');
  console.log('SUM', JSON.stringify(text.slice(sumIdx, sumIdx + 80)));
  const wordsIdx = text.indexOf('Five Lakh');
  console.log('WORDS AT', wordsIdx, JSON.stringify(text.slice(Math.max(0, wordsIdx - 40), wordsIdx + 20)));
  const dpnRs = text.indexOf('Place:');
  console.log('DPN HEAD', JSON.stringify(text.slice(dpnRs, dpnRs + 50)));
  const tickIdx = text.indexOf('Security Documents taken');
  console.log('TICK', JSON.stringify(text.slice(tickIdx, tickIdx + 90)));
  if (kind === 'secured') {
    const propIdx = text.indexOf('being:');
    console.log('PROP', JSON.stringify(text.slice(propIdx, propIdx + 80)));
  }
}
