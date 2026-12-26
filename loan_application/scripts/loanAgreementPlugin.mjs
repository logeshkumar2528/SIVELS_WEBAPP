import fs from 'fs';
import os from 'os';
import path from 'path';
import { generateLoanAgreementPdf } from './fillLoanAgreement.mjs';

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

export function loanAgreementPlugin() {
  return {
    name: 'loan-agreement-generate',
    configureServer(server) {
      server.middlewares.use('/operations/api/loan-agreement', async (req, res, next) => {
        if (req.method === 'OPTIONS') {
          res.statusCode = 204;
          res.end();
          return;
        }
        if (req.method !== 'POST') {
          next();
          return;
        }

        try {
          const payload = JSON.parse(((await readBody(req)) || '{}').replace(/^\uFEFF/, ''));
          const kind = payload.kind === 'secured' ? 'secured' : 'unsecured';
          if (!payload.fields || typeof payload.fields !== 'object') {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ message: 'Loan agreement fields are required.' }));
            return;
          }

          const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), 'loan-agreement-http-'));
          const outputPdfPath = path.join(outputDir, `${kind}-loan-agreement.pdf`);
          generateLoanAgreementPdf({
            kind,
            fields: payload.fields,
            outputPdfPath,
          });
          const pdf = fs.readFileSync(outputPdfPath);
          const fileName = `${kind}-loan-agreement.pdf`;
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/pdf');
          res.setHeader('Content-Disposition', `inline; filename="${fileName}"`);
          res.setHeader('X-Loan-Agreement-Kind', kind);
          res.end(pdf);
        } catch (error) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({
            message: error?.message || 'Unable to generate the loan agreement PDF.',
          }));
        }
      });
    },
  };
}
