import { makeTranslator } from './translator.mjs';
try {
    const translate = await makeTranslator();
    self.addEventListener('message', async ({ data: { id, variants, holdReplyMs = 0 } }) => {
        self.postMessage({ id, started: true });
        try {
            const hashes = [];
            for (const variant of variants) hashes.push(await translate(variant));
            // Deliberate fixture-only pending-reply window for deterministic terminate test.
            if (holdReplyMs) await new Promise((resolve) => setTimeout(resolve, holdReplyMs));
            self.postMessage({ id, hashes });
        } catch (error) {
            self.postMessage({ id, error: String(error) });
        }
    });
    self.postMessage({ ready: true });
} catch (error) {
    self.postMessage({ fatal: String(error) });
}
