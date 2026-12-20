// Managed by jconabree/foundry-standards. Edit there, then run tools/sync. Do not edit this copy.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import nodePath from 'node:path';

const { basename, extname, isAbsolute, join, relative, resolve, sep } = nodePath;

const TOOL_TIMEOUT_MS = 12_000;
const MAX_PROBLEMS = 20;
const SKIP_DIRS = new Set(['node_modules', 'dist', '.git']);
const LINTERS = {
    '.js': 'eslint',
    '.mjs': 'eslint',
    '.cjs': 'eslint',
    '.ts': 'eslint',
    '.css': 'stylelint',
};
const FORMAT_ONLY = new Set(['.json', '.yml', '.yaml', '.md', '.hbs', '.html']);

class Crash extends Error {}

function readInput() {
    try {
        const input = JSON.parse(readFileSync(0, 'utf8'));
        const filePath = input?.tool_input?.file_path;
        return typeof filePath === 'string' && filePath !== '' ? filePath : undefined;
    } catch {
        return;
    }
}

function run(project, bin, args) {
    const r = spawnSync(join(project, 'node_modules/.bin', bin), args, {
        cwd: project,
        encoding: 'utf8',
        timeout: TOOL_TIMEOUT_MS,
    });
    if (r.error) throw new Crash(`lint-on-edit: ${bin} failed (${r.error.message})`);
    return r;
}

function crash(bin, r) {
    const reason = r.stderr.trim().split('\n', 1)[0] || `exit ${r.status}`;
    return new Crash(`lint-on-edit: ${bin} failed (${reason})`);
}

function parseJson(text) {
    try {
        return JSON.parse(text);
    } catch {
        return;
    }
}

function prettier(project, file, rel, hasLinter) {
    const r = run(project, 'prettier', ['--write', '--log-level', 'error', file]);
    if (r.status === 0) return [];
    if (r.status === 2 && r.stderr.includes('SyntaxError')) {
        if (hasLinter) return [];
        const text = r.stderr.split('\n').find((l) => l.includes('SyntaxError')) ?? '';
        const loc = /\((\d+):(\d+)\)\s*$/u.exec(text);
        const message = text.replace(/^\[error\]\s*/u, '').replace(/^.*?SyntaxError:\s*/u, '');
        return [
            {
                line: loc?.[1] ?? 1,
                column: loc?.[2] ?? 1,
                rule: 'prettier',
                message: message.replace(/\s*\(\d+:\d+\)\s*$/u, ''),
            },
        ];
    }
    throw crash('prettier', r);
}

function eslint(project, file) {
    const r = run(project, 'eslint', ['--fix', '--format', 'json', file]);
    const results = r.status === 0 || r.status === 1 ? parseJson(r.stdout) : undefined;
    if (!Array.isArray(results)) throw crash('eslint', r);
    return results
        .flatMap((result) => result.messages)
        .filter((m) => !(m.ruleId === null && m.message.startsWith('File ignored')))
        .map((m) => ({
            line: m.line ?? 1,
            column: m.column ?? 1,
            rule: m.ruleId ?? 'parse',
            message: m.message,
        }));
}

function stylelint(project, file) {
    const r = run(project, 'stylelint', ['--fix', '--formatter', 'json', file]);
    // Stylelint writes the JSON report to stderr when problems remain, stdout otherwise.
    const results =
        r.status === 0 || r.status === 2
            ? (parseJson(r.stderr) ?? parseJson(r.stdout) ?? (r.status === 0 ? [] : undefined))
            : undefined;
    if (!Array.isArray(results)) throw crash('stylelint', r);
    return results
        .flatMap((result) => [
            ...(result.parseErrors ?? []).map((e) => ({ ...e, rule: e.rule ?? 'parse' })),
            ...result.warnings,
        ])
        .map((w) => ({
            line: w.line ?? 1,
            column: w.column ?? 1,
            rule: w.rule ?? 'parse',
            message: w.text ?? w.message ?? '',
        }));
}

function jsonProblems(file, rel) {
    const base = basename(file);
    const jsonc = /^(?:ts|js)config.*\.json$/u.test(base) || rel.split(sep).includes('.vscode');
    if (jsonc) return [];
    const text = readFileSync(file, 'utf8');
    try {
        JSON.parse(text);
        return [];
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const lc = /line (\d+) column (\d+)/u.exec(message);
        if (lc) return [{ line: lc[1], column: lc[2], rule: 'json', message }];
        const pos = /position (\d+)/u.exec(message);
        if (!pos) return [{ line: 1, column: 1, rule: 'json', message }];
        const before = text.slice(0, Number(pos[1])).split('\n');
        return [{ line: before.length, column: before.at(-1).length + 1, rule: 'json', message }];
    }
}

function collect(project, file, rel) {
    const ext = extname(file);
    const linter = LINTERS[ext];
    const problems = prettier(project, file, rel, linter !== undefined);
    if (linter === 'eslint') problems.push(...eslint(project, file));
    else if (linter === 'stylelint') problems.push(...stylelint(project, file));
    if (ext === '.json' && problems.length === 0) problems.push(...jsonProblems(file, rel));
    return problems;
}

function main() {
    const filePath = readInput();
    if (filePath === undefined) return 0;
    const project = resolve(process.env.CLAUDE_PROJECT_DIR || process.cwd());
    const file = resolve(project, filePath);
    const rel = relative(project, file);
    if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return 0;
    const parts = rel.split(sep);
    if (parts.some((p) => SKIP_DIRS.has(p))) return 0;
    const ext = extname(file);
    if (!Object.hasOwn(LINTERS, ext) && !FORMAT_ONLY.has(ext)) return 0;
    if (!existsSync(file) || !statSync(file).isFile()) return 0;
    if (!existsSync(join(project, 'node_modules/.bin'))) {
        process.stderr.write('lint-on-edit: node_modules missing; run npm ci\n');
        return 0;
    }
    let problems;
    try {
        problems = collect(project, file, rel);
    } catch (error) {
        if (!(error instanceof Crash)) throw error;
        process.stderr.write(`${error.message}\n`);
        return 0;
    }
    if (problems.length === 0) return 0;
    const shown = rel.split(sep).join('/');
    const lines = problems
        .slice(0, MAX_PROBLEMS)
        .map((p) => `${shown}:${p.line}:${p.column} ${p.rule} ${p.message}`);
    if (problems.length > MAX_PROBLEMS) lines.push(`… ${problems.length - MAX_PROBLEMS} more`);
    process.stderr.write(`${lines.join('\n')}\n`);
    return 2;
}

process.exitCode = main();
