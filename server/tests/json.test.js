import test from 'node:test';
import assert from 'node:assert/strict';
import { JsonOutputError, parseJsonLoose, removeTrailingCommas, schemaExample } from '../modules/ai/json.js';
import {
  IMAGE_TOKEN_ESTIMATE,
  estimateMessagesTokens,
  estimateTokens,
  fitMessagesToBudget,
  messagesContainImage,
  truncateTextToTokens,
} from '../lib/tokens.js';
import { buildChunkRows, chunkText } from '../modules/resources/chunking.js';
import { withJsonInstruction } from '../modules/ai/generate.js';

test('parseJsonLoose : JSON pur, objet et tableau', () => {
  assert.deepEqual(parseJsonLoose('{"a":1,"b":[true,null,"x"]}'), { a: 1, b: [true, null, 'x'] });
  assert.deepEqual(parseJsonLoose('[{"a":1},{"b":2}]'), [{ a: 1 }, { b: 2 }]);
  assert.deepEqual(parseJsonLoose('  \n {"x": "été"} \n '), { x: 'été' });
});

test('parseJsonLoose : blocs Markdown ```json et texte autour', () => {
  const fenced = 'Voici le résultat :\n```json\n{"question":"Combien font 2+2 ?","answer":4}\n```\nBonne chance !';
  assert.deepEqual(parseJsonLoose(fenced), { question: 'Combien font 2+2 ?', answer: 4 });

  const plainFence = '```\n{"ok": true}\n```';
  assert.deepEqual(parseJsonLoose(plainFence), { ok: true });

  const uppercaseFence = '```JSON\n{"ok": true}\n```';
  assert.deepEqual(parseJsonLoose(uppercaseFence), { ok: true });

  const multipleFences = 'Exemple :\n```json\n{"exemple": true}\n```\nRéponse :\n```json\n{"answer": 42}\n```';
  assert.deepEqual(parseJsonLoose(multipleFences), { answer: 42 });
});

test('parseJsonLoose : fence non refermée (réponse tronquée)', () => {
  const unclosed = '```json\n{"a": [1, 2, {"b": "ok"}]}\n';
  assert.deepEqual(parseJsonLoose(unclosed), { a: [1, 2, { b: 'ok' }] });
});

test('parseJsonLoose : virgules finales hors chaînes uniquement', () => {
  const input = '{"list":[1,2,3,],"text":"a,} b","nested":{"x":1,},}';
  assert.deepEqual(parseJsonLoose(input), { list: [1, 2, 3], text: 'a,} b', nested: { x: 1 } });
  assert.equal(removeTrailingCommas('{"t":"a,} b",}'), '{"t":"a,} b"}');
  assert.equal(removeTrailingCommas('[1, 2 , ]'), '[1, 2  ]');
});

test('parseJsonLoose : texte avant/après, accolades dans les chaînes, échappements', () => {
  const withProse = 'Bien sûr ! Voici le JSON demandé : {"ok": true, "n": 3} J’espère que cela convient.';
  assert.deepEqual(parseJsonLoose(withProse), { ok: true, n: 3 });

  const tricky = '```json\n{"text":"Il a dit \\"bravo}\\" puis ,} et {","n":1}\n```';
  assert.deepEqual(parseJsonLoose(tricky), { text: 'Il a dit "bravo}" puis ,} et {', n: 1 });
});

test('parseJsonLoose : préfère l’objet au tableau crocheté dans la prose', () => {
  const input = 'Règle [1] : le résultat est {"answer": 42}.';
  assert.deepEqual(parseJsonLoose(input), { answer: 42 });
});

test('parseJsonLoose : entrées invalides', () => {
  assert.throws(() => parseJsonLoose('Je ne peux pas répondre.'), JsonOutputError);
  assert.throws(() => parseJsonLoose(''), JsonOutputError);
  assert.throws(() => parseJsonLoose('   '), JsonOutputError);
  assert.throws(() => parseJsonLoose(null), JsonOutputError);
  assert.throws(() => parseJsonLoose('{"a": 1'), JsonOutputError);
  assert.throws(() => parseJsonLoose('```json\n{"a": }\n```'), JsonOutputError);
});

test('tokens : estimation, troncature début + fin, budget de messages', () => {
  assert.equal(estimateTokens(''), 0);
  assert.equal(estimateTokens('abcd'), 2);
  assert.equal(estimateTokens('a'.repeat(360)), 100);

  const longText = `Début du document. ${'phrase de remplissage. '.repeat(200)}FIN DU DOCUMENT.`;
  const truncated = truncateTextToTokens(longText, 100);
  assert.ok(estimateTokens(truncated) <= 100, 'le texte tronqué doit tenir dans le budget');
  assert.ok(truncated.startsWith('Début du document.'));
  assert.ok(truncated.endsWith('FIN DU DOCUMENT.'));
  assert.match(truncated, /contenu tronqué/);
  assert.equal(truncateTextToTokens('court', 100), 'court');
  assert.equal(truncateTextToTokens('abc', 0), '');
});

test('tokens : fitMessagesToBudget conserve système + dernière question et coupe l’historique', () => {
  const messages = [
    { role: 'system', content: 'Tu es un tuteur concis.' },
    { role: 'user', content: 'ancien message '.repeat(200) },
    { role: 'assistant', content: 'ancienne réponse '.repeat(200) },
    { role: 'user', content: 'Question finale ?' },
  ];
  const before = JSON.stringify(messages);
  const fitted = fitMessagesToBudget(messages, 400);
  assert.ok(fitted);
  assert.equal(JSON.stringify(messages), before, 'les messages d’origine ne doivent pas être mutés');
  assert.equal(fitted[0].role, 'system');
  assert.equal(fitted[0].content, 'Tu es un tuteur concis.');
  assert.equal(fitted[fitted.length - 1].content, 'Question finale ?');
  assert.ok(fitted.length < messages.length, 'l’historique ancien doit être supprimé');
  assert.ok(estimateMessagesTokens(fitted) <= 400 - 96);
});

test('tokens : fitMessagesToBudget tronque surtout le dernier message trop long', () => {
  const messages = [
    { role: 'system', content: 'Consigne système importante.' },
    { role: 'user', content: `Début ${'données '.repeat(400)} FIN` },
  ];
  const fitted = fitMessagesToBudget(messages, 500);
  assert.ok(fitted);
  assert.equal(fitted[0].content, 'Consigne système importante.', 'le système doit rester intact quand c’est possible');
  const userText = fitted[1].content;
  assert.ok(estimateTokens(userText) < estimateTokens(messages[1].content));
  assert.ok(userText.startsWith('Début'));
  assert.ok(userText.endsWith('FIN'));
  assert.match(userText, /contenu tronqué/);
  assert.ok(estimateMessagesTokens(fitted) <= 500 - 96);
});

test('tokens : un système énorme n’efface pas une question courte', () => {
  const messages = [
    { role: 'system', content: `Système ${'règle '.repeat(1500)}` },
    { role: 'user', content: 'Ma question courte ?' },
  ];
  const fitted = fitMessagesToBudget(messages, 300);
  assert.ok(fitted);
  assert.ok(estimateMessagesTokens(fitted) <= 300 - 96);
  assert.equal(fitted[1].content, 'Ma question courte ?');
  assert.match(fitted[0].content, /Système/);
});

test('tokens : budget incompressible avec images => null', () => {
  const imageMessage = {
    role: 'user',
    content: [
      { type: 'text', text: 'Analyse cette image.' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
    ],
  };
  assert.equal(messagesContainImage([imageMessage]), true);
  assert.equal(messagesContainImage([{ role: 'user', content: 'texte' }]), false);
  assert.equal(IMAGE_TOKEN_ESTIMATE, 1000);
  assert.equal(fitMessagesToBudget([imageMessage], 500), null);
  const fitted = fitMessagesToBudget([imageMessage], 3000);
  assert.ok(fitted);
});

test('chunking : découpe bornée, texte vide, lignes de code et gros paragraphe', () => {
  assert.deepEqual(chunkText(''), []);
  assert.deepEqual(chunkText('   \n\n  '), []);
  assert.throws(() => chunkText('texte', 50), RangeError);

  const paragraphs = Array.from({ length: 12 }, (_, index) => `## Section ${index + 1}\n\n${'Contenu détaillé de la section. '.repeat(6)}`);
  const content = paragraphs.join('\n\n');
  const chunks = chunkText(content, 600);
  assert.ok(chunks.length >= 3);
  for (const chunk of chunks) {
    assert.ok(chunk.length <= 600, `chunk trop long : ${chunk.length}`);
    assert.ok(chunk.trim().length > 0);
  }
  assert.ok(chunks[0].startsWith('## Section 1'));

  const giantParagraph = 'Un très long paragraphe sans coupure. '.repeat(120);
  const giantChunks = chunkText(giantParagraph, 500);
  assert.ok(giantChunks.length >= 8);
  for (const chunk of giantChunks) assert.ok(chunk.length <= 500);

  const codeBlock = ['```python', ...Array.from({ length: 40 }, (_, i) => `x_${i} = ${i} * 2`), '```'].join('\n');
  const codeChunks = chunkText(codeBlock, 300);
  for (const chunk of codeChunks) assert.ok(chunk.length <= 300);
  assert.ok(codeChunks.join('\n').includes('x_39 = 39 * 2'));

  const rows = buildChunkRows('Paragraphe court.\n\nSecond paragraphe.');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].chunkIndex, 0);
  assert.ok(rows[0].tokenEstimate > 0);
});

test('schemaExample : exemple minimal conforme (objets, tableaux à un élément, énumérations)', () => {
  const schema = {
    type: 'object',
    required: ['items', 'mode'],
    properties: {
      mode: { enum: ['a', 'b'] },
      count: { type: 'integer', minimum: 2 },
      items: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            label: { type: 'string' },
            ok: { type: 'boolean' },
            note: { type: ['null', 'string'] },
          },
        },
      },
    },
  };
  assert.deepEqual(schemaExample(schema), {
    mode: 'a',
    count: 2,
    items: [{ label: '...', ok: true, note: null }],
  });
  assert.deepEqual(schemaExample({ type: 'object', properties: {} }), {});
  assert.equal(schemaExample(null), '...');
});

test('withJsonInstruction : ajoute la consigne au système existant ou en crée un', () => {
  const schema = { type: 'object', required: ['answer'], properties: { answer: { type: 'integer' } } };

  const withoutSystem = withJsonInstruction([{ role: 'user', content: 'Question' }], schema);
  assert.equal(withoutSystem.length, 2);
  assert.equal(withoutSystem[0].role, 'system');
  assert.match(withoutSystem[0].content, /EXCLUSIVEMENT par un objet JSON valide/);
  assert.ok(withoutSystem[0].content.includes('"answer"'));
  assert.ok(withoutSystem[0].content.includes('{"answer":0}'));
  assert.match(withoutSystem[0].content, /ne recopie jamais le schéma/);

  const withSystem = withJsonInstruction(
    [
      { role: 'system', content: 'Tu es professeur de maths.' },
      { role: 'user', content: 'Question' },
    ],
    schema,
    'Consigne supplémentaire.',
  );
  assert.equal(withSystem.length, 2);
  assert.ok(withSystem[0].content.startsWith('Tu es professeur de maths.'));
  assert.match(withSystem[0].content, /Consigne supplémentaire\./);
  assert.equal(withSystem[1].content, 'Question');
});
