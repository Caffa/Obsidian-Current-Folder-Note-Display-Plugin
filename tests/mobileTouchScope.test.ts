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
        const stripped = rest.replace(/\/\*[\s\S]*?\*\//g, '');
        const matches = stripped.match(/[^{}\/]+\{/g) || [];
        assert.ok(matches.length > 0, 'no rules found in section 7');
        for (const match of matches) {
            const selector = match.replace(/\{$/, '').trim();
            if (!selector) continue;
            for (const seg of selector.split(',')) {
                const s = seg.trim();
                if (!s) continue;
                assert.ok(
                    /^body\.is-mobile\b/.test(s) || /^body\.theme-[\w-]+\.is-mobile\b/.test(s),
                    `unprefixed selector in section 7: ${s}`
                );
            }
        }

        assert.ok(css.includes('classic-ruling: floors apply to classic on touch platforms only'));
    });
});
