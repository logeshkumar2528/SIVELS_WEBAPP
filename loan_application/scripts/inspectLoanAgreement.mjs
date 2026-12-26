import fs from 'fs';
import path from 'path';

const tmp = path.join(process.env.TEMP, 'loan-agreements');

function textOf(xml) {
  return [...xml.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map((match) => match[1]).join('');
}

function dumpXmlAround(xml, concatenatedNeedle) {
  const texts = [];
  const pattern = /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g;
  let match = pattern.exec(xml);
  let cursor = 0;
  const spans = [];
  while (match) {
    spans.push({ start: match.index, end: match.index + match[0].length, text: match[1], concatStart: cursor });
    cursor += match[1].length;
    match = pattern.exec(xml);
  }
  const full = spans.map((span) => span.text).join('');
  const idx = full.indexOf(concatenatedNeedle);
  if (idx < 0) return { found: false, snippet: '' };
  const startSpan = spans.find((span) => span.concatStart + span.text.length > idx) || spans[0];
  const endIdx = idx + concatenatedNeedle.length + 220;
  const endSpan = spans.find((span) => span.concatStart + span.text.length >= endIdx) || spans[spans.length - 1];
  return {
    found: true,
    concat: full.slice(idx, idx + 260),
    xml: xml.slice(startSpan.start, endSpan.end + 80),
  };
}

for (const kind of ['unsecured', 'secured']) {
  const xml = fs.readFileSync(path.join(tmp, kind, 'word', 'document.xml'), 'utf8');
  console.log(`\n======== ${kind} ========`);
  for (const needle of [
    'Security Documents taken',
    'the sum of Rs.',
    '(Rupees',
    'Name of Borrower:',
    'Date:',
    'Loan Account No.',
    'piece and parcel',
    'Place:',
    'Aged:',
    'Residential Address',
    'In ',
    'Demand Promissory Note',
  ]) {
    const dump = dumpXmlAround(xml, needle);
    console.log('\n---', needle, dump.found ? 'FOUND' : 'MISSING');
    if (dump.found) {
      console.log('TEXT:', JSON.stringify(dump.concat));
      console.log('XML:', dump.xml.slice(0, 1400));
    }
  }
}
