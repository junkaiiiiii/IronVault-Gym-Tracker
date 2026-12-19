#!/usr/bin/env node
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');
function load(relative, dependencies = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root, relative), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText, { exports, require: name => {
    assert.ok(name in dependencies, 'Unexpected dependency: ' + name);
    return dependencies[name];
  } });
  return exports;
}
const legal = load('src/constants/legal.ts');
const versions = load('src/utils/legalVersions.ts', { '../constants/legal': legal });
const html = fs.readFileSync(path.join(root, 'ironvault-web/public/index.html'), 'utf8');
const escape = value => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
for (const key of ['terms', 'privacy']) {
  const document = legal.LEGAL_DOCUMENTS[key];
  const start = html.indexOf(`<section id="${key}"`);
  assert.ok(start !== -1);
  const section = html.slice(start, html.indexOf('</section>', start));
  assert.ok(section.includes(document.version));
  for (const item of document.sections) {
    assert.ok(section.includes(`<h3>${escape(item.title)}</h3>`), item.title);
    assert.ok(section.includes(`<p>${escape(item.body)}</p>`), 'Web/app mismatch: ' + item.title);
  }
  assert.ok(section.includes('Wong Jun Kai'));
}
assert.ok(html.includes('Last Updated: ' + legal.LEGAL_LAST_UPDATED));
assert.equal(versions.isCurrentLegalAcceptance({ termsVersion: 'terms-2026-06-23', privacyVersion: 'privacy-2026-06-23' }), false);
assert.equal(versions.isCurrentLegalAcceptance(legal.CURRENT_LEGAL_ACCEPTANCE), true);
assert.equal(versions.isCurrentLegalAcceptance({ ...legal.CURRENT_LEGAL_ACCEPTANCE, privacyVersion: 'privacy-2026-06-23' }), false);
console.log('PASS web/app legal text parity, dates, operator identity, and renewed acceptance');
