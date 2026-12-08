import { describe, it } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const css = fs.readFileSync(path.resolve(__dirname, '..', 'styles.css'), 'utf8');

describe('mobile touch scope', () => {
    it('section 7 is scoped and classically ruled', () => {
        const count = (css.match(/@media/g) || []).length;
        assert.strictEqual(count, 2, '@media occurrences');

        const header = '7. Mobile touch adaptation';
        const idx = css.lastIndexOf(header);
        assert.ok(idx !== -1, 'section 7 header missing');
        const rest = css.slice(idx);
        const lines = rest.split(/\r?\n/);
        const selectorLine = (line: string) => {
            const t = line.trim();
            if (!t || t.startsWith('/*') || t.startsWith('*') || t === '{' || t === '}') return false;
            if (t.endsWith(';')) return false;
            return t.endsWith('{');
        };
        for (const line of lines) {
            if (!selectorLine(line)) continue;
            const t = line.trim();
            assert.ok(
                /^body\.is-mobile\b/.test(t) || /^body\.theme-[\w-]+\.is-mobile\b/.test(t),
                `unprefixed selector in section 7: ${t}`
            );
        }

        assert.ok(
            css.includes('DESIGN.md §7 ruling') ||
            css.includes('classic-ruling') ||
            css.includes('floors apply to classic on touch')
        );
    });
});
