import test from 'node:test';
import assert from 'node:assert/strict';
import {
  api,
  createLibraryFixture,
  createPasteResource,
  startTestServer,
} from './support/helpers.js';
import { setupMockAi } from './support/ai-mock.js';
import { openDatabase } from '../db/index.js';
import {
  attachExercisePassages,
  attachQuestionPassage,
  buildQuestionQuery,
  createPassageIndex,
  findCoursePassage,
  findPassageInIndex,
  markdownToPlain,
  slugifyHeading,
  splitResourceSections,
} from '../modules/practice/passages.js';

const QUIZ_COURSE = `# Suites numériques

## Définition de la suite géométrique

Une suite géométrique est une suite de nombres où chaque terme s'obtient en multipliant le précédent par un nombre constant appelé raison. Pour tout entier naturel n, on a donc u_{n+1} = q × u_n.

## Somme des termes

La somme des premiers termes d'une suite géométrique se calcule à partir du premier terme et de la raison avec la formule u_0 × (1 - q^{n+1}) / (1 - q).

## Fonction exponentielle

La fonction exponentielle est dérivable sur les nombres réels et sa dérivée est égale à elle-même.
`;

const PHOTOSYNTHESE_COURSE = `# Cellule

## Photosynthèse

La photosynthèse produit du glucose grâce à la lumière du soleil et aux chloroplastes. Elle libère du dioxygène dans l'atmosphère.
`;

function quizPayload() {
  return {
    questions: [
      {
        prompt: "Qu'est-ce qu'une suite géométrique ?",
        options: [
          "Une suite où chaque terme s'obtient en multipliant le précédent par une raison constante",
          "Une suite dont la somme des termes est toujours nulle",
          "Une fonction exponentielle dérivable sur les nombres réels",
          "Une suite de nombres dont la différence est constante",
        ],
        correctIndex: 0,
        explanation:
          "Une suite géométrique se définit par une raison : chaque terme s'obtient en multipliant le terme précédent par cette raison constante.",
      },
      {
        prompt: 'Quelle est la dérivée de la fonction exponentielle ?',
        options: [
          'La fonction exponentielle elle-même',
          'Le logarithme népérien',
          'Une constante nulle',
          'La fonction inverse',
        ],
        correctIndex: 0,
        explanation:
          'La fonction exponentielle est dérivable sur les nombres réels et sa dérivée est égale à elle-même.',
      },
      {
        prompt: "Quelle est la capitale de l'Australie ?",
        options: ['Canberra', 'Sydney', 'Melbourne', 'Perth'],
        correctIndex: 0,
        explanation:
          "La capitale fédérale de l'Australie est Canberra, située dans le Territoire de la capitale australienne.",
      },
      {
        prompt: 'Comment appelle-t-on le nombre constant q d’une suite géométrique ?',
        options: ['La raison', 'La différence', 'Le terme général', 'La somme'],
        correctIndex: 0,
        explanation: 'Le nombre constant q qui multiplie chaque terme s’appelle la raison de la suite géométrique.',
      },
      {
        prompt: 'Quel est le premier terme d’une suite géométrique de raison 2 et de terme u_1 = 6 ?',
        options: ['3', '4', '12', '2'],
        correctIndex: 0,
        explanation: 'On divise u_1 par la raison 2 pour obtenir u_0 = 3.',
      },
    ],
  };
}

function photosyntheseQuizPayload() {
  return {
    questions: Array.from({ length: 5 }, (_, index) => ({
      prompt:
        index === 0
          ? 'Quels sont les produits de la photosynthèse ?'
          : `Question de botanique numéro ${index + 1} sans rapport avec le cours.`,
      options:
        index === 0
          ? ['Le glucose et le dioxygène', 'Le dioxyde de carbone et l’eau', 'L’azote et le méthane', 'Le fer et le cuivre']
          : [`Option A${index}`, `Option B${index}`, `Option C${index}`, `Option D${index}`],
      correctIndex: 0,
      explanation:
        index === 0
          ? 'La photosynthèse produit du glucose grâce à la lumière du soleil et libère du dioxygène grâce aux chloroplastes.'
          : `Explication sans lien ${index + 1}.`,
    })),
  };
}

const EXERCISE_COURSE = `# Suites

## Raison et définition

Une suite géométrique est définie par sa raison : chaque terme s'obtient en multipliant le précédent par la raison. La raison est un nombre constant.

## Somme des termes

La somme des premiers termes d'une suite géométrique se calcule avec la formule u_0 × (1 - q^{n+1}) / (1 - q).
`;

function gradingPayload() {
  return {
    grade: 11,
    bareme: [
      { critere: 'Reconnaissance de la raison', points: 10, attribues: 6, commentaire: 'Raison correcte mais oubli du terme précédent.' },
      { critere: 'Formule de la somme', points: 10, attribues: 5, commentaire: 'Formule mal recopiée.' },
    ],
    pointsJustes: ['La raison est un nombre constant.'],
    erreurs: [
      {
        type: 'erreur',
        description: 'Confusion entre la raison et la différence dans une suite géométrique',
        conseil: 'Relire la définition de la raison d’une suite géométrique.',
      },
      {
        type: 'oubli',
        description: 'Oubli de la multiplication par le terme précédent pour obtenir le terme suivant',
        conseil: 'Relire la définition : chaque terme s’obtient en multipliant le précédent par la raison constante.',
      },
      {
        type: 'erreur',
        description: 'Formule fausse pour la somme des termes',
        conseil: 'Revoir la formule de la somme des premiers termes.',
      },
      {
        type: 'oubli',
        description: 'Asymptote verticale oubliée dans le tableau de variation',
        conseil: 'Revoir la limite aux bornes du domaine.',
      },
    ],
    methodeAttendue: 'Identifier la raison puis appliquer la formule de la somme.',
    corrige: 'La raison vaut 3 et la somme vaut 40.',
  };
}

test('passages : découpage en sections et identifiants alignés sur le lecteur', () => {
  const markdown = `# Cours de mathématiques

## Les **suites** géométriques

Une suite est géométrique.

### Définition formelle

Définition.

#### Remarque importante

Détail.

\`\`\`js
## titre dans un bloc de code
\`\`\`

## Les suites géométriques

Deuxième section.

Titre setext
------------

Contenu setext.

<h3>Section HTML</h3>

Contenu HTML.

> ## Titre cité

Contenu cité.

# Nouvelle partie

Texte après h1.
`;
  const sections = splitResourceSections(markdown);
  assert.deepEqual(
    sections.map((section) => [section.sectionTitle, section.sectionId]),
    [
      ['Les suites géométriques', 'section-0-les-suites-geometriques'],
      ['Définition formelle', 'section-1-definition-formelle'],
      ['Les suites géométriques', 'section-2-les-suites-geometriques'],
      ['Titre setext', 'section-3-titre-setext'],
      ['Section HTML', 'section-4-section-html'],
      ['Titre cité', 'section-5-titre-cite'],
      [null, null],
    ],
  );
  assert.match(sections[0].body, /Une suite est géométrique\./);
  assert.match(sections[1].body, /Remarque importante/);
  assert.match(sections[1].body, /## titre dans un bloc de code/);
  assert.match(sections[6].body, /Texte après h1\./);
  assert.equal(slugifyHeading('Les suites géométriques'), 'les-suites-geometriques');
  assert.equal(slugifyHeading(''), 'section');
  // Titre vide : même identifiant que MarkdownView (`section-<index>-section`).
  const empty = splitResourceSections('## \n\nContenu.\n\n### \n\nSuite.\n');
  assert.deepEqual(
    empty.map((section) => section.sectionId),
    ['section-0-section', 'section-1-section'],
  );
});

test('passages : conversion en texte lisible (Markdown, code et LaTeX)', () => {
  const plain = markdownToPlain(
    '## Titre\n\nOn a $u_{n+1} = q \\\\times u_n$ avec **la raison** et `code`.\n\n```\nsecret du bloc\n```\n\n- élément de liste',
  );
  assert.match(plain, /Titre/);
  assert.match(plain, /×/);
  assert.match(plain, /la raison/);
  assert.match(plain, /élément de liste/);
  assert.doesNotMatch(plain, /secret du bloc/);
  assert.doesNotMatch(plain, /\*\*/);
  assert.doesNotMatch(plain, /^##/m);
  assert.equal(markdownToPlain(''), '');
});

test('passages : seuil de correspondance, pondération rare et extrait ciblé', () => {
  const longPlain =
    `${'Rappel introductif sans lien direct avec le sujet. '.repeat(4)}` +
    'La Photosynthèse produit du glucose grâce à la lumière du soleil. ' +
    `${'Développement secondaire sans intérêt particulier. '.repeat(5)}`;
  const candidate = {
    resourceId: 4,
    resourceTitle: 'Biologie',
    sectionTitle: 'Photosynthèse',
    sectionId: 'section-0-photosynthese',
    plain: longPlain,
    keywords: new Set(['photosynthese', 'produit', 'glucose', 'lumiere', 'soleil']),
    titleKeywords: new Set(['photosynthese']),
  };
  // Total élevé : un mot-clé rare atteint le poids 1,5 et un mot-clé fréquent non.
  const index = {
    total: 20,
    df: new Map([
      ['photosynthese', 1],
      ['produit', 19],
      ['glucose', 19],
      ['lumiere', 19],
      ['soleil', 19],
    ]),
    candidates: [candidate],
  };

  // Un seul mot-clé rare : accepté.
  const rare = findPassageInIndex(index, 'photosynthèse');
  assert.ok(rare);
  assert.equal(rare.resourceId, 4);
  assert.equal(rare.sectionId, 'section-0-photosynthese');
  assert.equal(rare.resourceTitle, 'Biologie');
  assert.equal(rare.highlight, 'Photosynthèse');
  assert.match(rare.excerpt, /Photosynthèse/);
  assert.match(rare.excerpt, /^…/);
  assert.match(rare.excerpt, /…$/);
  assert.ok(rare.excerpt.length <= 330, `extrait trop long : ${rare.excerpt.length}`);

  // Un seul mot-clé fréquent : refusé (pas de passage douteux).
  assert.equal(findPassageInIndex(index, 'produit'), null);
  // Deux mots-clés distincts fréquents : accepté.
  assert.ok(findPassageInIndex(index, 'produit glucose'));

  // Plafond d'extrait personnalisé.
  const short = findPassageInIndex(index, 'photosynthèse produit', { maxChars: 120 });
  assert.ok(short);
  assert.ok(short.excerpt.length <= 130, `extrait court trop long : ${short.excerpt.length}`);

  // Correspondance uniquement sur le titre : repli sur les 6 premiers mots.
  const titleOnlyIndex = {
    total: 20,
    df: new Map([['respiration', 1]]),
    candidates: [
      {
        resourceId: 8,
        resourceTitle: 'Bio',
        sectionTitle: 'Respiration',
        sectionId: 'section-0-respiration',
        plain: 'La mitochondrie fournit energie cellulaire grace au glucose.',
        keywords: new Set(['mitochondrie', 'energie', 'cellulaire', 'grace', 'glucose']),
        titleKeywords: new Set(['respiration']),
      },
    ],
  };
  const titleOnly = findPassageInIndex(titleOnlyIndex, 'respiration');
  assert.ok(titleOnly);
  assert.equal(titleOnly.highlight, 'La mitochondrie fournit energie cellulaire grace');
  assert.equal(titleOnly.excerpt, 'La mitochondrie fournit energie cellulaire grace au glucose.');

  // Requête sans mot-clé exploitable : aucun passage.
  assert.equal(findPassageInIndex(index, 'le la les'), null);
  assert.equal(findPassageInIndex({ candidates: [], df: new Map(), total: 0 }, 'photosynthèse'), null);
});

test('passages : requête de question et garde-fous de feedback', () => {
  assert.equal(
    buildQuestionQuery({
      type: 'qcm',
      prompt: 'Question ?',
      options: ['A', 'Bonne réponse', 'C', 'D'],
      correctIndex: 1,
      explanation: 'Explication.',
    }),
    'Question ?\nBonne réponse\nExplication.',
  );
  assert.equal(
    buildQuestionQuery({
      type: 'definition',
      prompt: 'Définir :',
      answers: ['terme', 'variante'],
      explanation: '',
    }),
    'Définir :\nterme variante',
  );

  const db = openDatabase(':memory:');
  try {
    const question = { chapterId: 1, resourceId: null };
    const hidden = { revealed: false };
    assert.equal(attachQuestionPassage(db, question, hidden, false), hidden);
    assert.equal('coursePassage' in hidden, false);

    const correct = { revealed: true, answered: true, correct: true };
    attachQuestionPassage(db, question, correct, true);
    assert.equal('coursePassage' in correct, false);

    const unanswered = { revealed: true, answered: false, correct: false };
    attachQuestionPassage(db, question, unanswered, false);
    assert.equal('coursePassage' in unanswered, false);

    // Aucune correspondance : la propriété n'est pas ajoutée (pas de `null`).
    const wrong = { revealed: true, answered: true, correct: false };
    attachQuestionPassage(
      db,
      { chapterId: 1, resourceId: null, type: 'qcm', prompt: 'Capitale ?', options: ['A', 'B'], correctIndex: 0, explanation: '' },
      wrong,
      false,
    );
    assert.equal('coursePassage' in wrong, false);

    assert.deepEqual(attachExercisePassages(db, { chapterId: 1, errors: [] }), []);
    const noExercise = {
      chapterId: 1,
      exerciseTitle: 'Exercice',
      errors: [{ description: 'Rien ici', conseil: '' }],
    };
    assert.deepEqual(attachExercisePassages(db, noExercise), []);
  } finally {
    db.close();
  }
});

test('passages : périmètre chapitre/ressource, formatted_content prioritaire, ressource supprimée sans repli', () => {
  const db = openDatabase(':memory:');
  try {
    const subjectId = db.prepare('INSERT INTO subjects (name) VALUES (?) RETURNING id').get('SVT').id;
    const chapterId = db.prepare('INSERT INTO chapters (subject_id, title) VALUES (?, ?) RETURNING id').get(
      subjectId,
      'Cellule',
    ).id;
    const otherChapterId = db.prepare('INSERT INTO chapters (subject_id, title) VALUES (?, ?) RETURNING id').get(
      subjectId,
      'Autre chapitre',
    ).id;
    const insertResource = db.prepare(
      `INSERT INTO resources (chapter_id, title, type, source_kind, content, formatted_content)
       VALUES (?, ?, 'course', 'paste', ?, ?) RETURNING id`,
    );
    const r1 = insertResource.get(
      chapterId,
      'Cours photosynthèse',
      '## Photosynthèse\n\nLa photosynthèse produit du glucose grâce à la lumière et aux chloroplastes.',
      null,
    ).id;
    const r2 = insertResource.get(
      chapterId,
      'Cours respiration',
      '## Respiration cellulaire\n\nLa respiration cellulaire dégrade le glucose pour produire de l’énergie sous forme d’ATP dans la mitochondrie.',
      null,
    ).id;
    insertResource.get(
      otherChapterId,
      'Cours hors chapitre',
      '## Hors chapitre\n\nLa photosynthèse produit du glucose grâce à la lumière du soleil.',
      null,
    );

    const chapterIndex = createPassageIndex(db, { chapterId });
    const resourceIds = new Set(chapterIndex.candidates.map((entry) => entry.resourceId));
    assert.deepEqual([...resourceIds].sort((a, b) => a - b), [r1, r2]);

    const scoped = createPassageIndex(db, { chapterId, resourceId: r1 });
    assert.ok(scoped.candidates.length > 0);
    assert.ok(scoped.candidates.every((entry) => entry.resourceId === r1));

    // La question générée depuis r1 ne doit pas trouver le passage de r2.
    assert.equal(
      findCoursePassage(db, {
        chapterId,
        resourceId: r1,
        query: 'respiration cellulaire mitochondrie ATP énergie',
      }),
      null,
    );
    const r2Passage = findCoursePassage(db, {
      chapterId,
      resourceId: r2,
      query: 'respiration cellulaire mitochondrie énergie ATP',
    });
    assert.ok(r2Passage);
    assert.equal(r2Passage.resourceId, r2);
    assert.equal(r2Passage.sectionId, 'section-0-respiration-cellulaire');

    // formatted_content non vide prioritaire sur content.
    db.prepare('UPDATE resources SET formatted_content = ? WHERE id = ?').run(
      '## Fermentation\n\nLa fermentation lactique produit de l’acide lactique dans les muscles.',
      r2,
    );
    assert.equal(
      findCoursePassage(db, {
        chapterId,
        resourceId: r2,
        query: 'respiration cellulaire mitochondrie énergie ATP',
      }),
      null,
    );
    const formattedPassage = findCoursePassage(db, {
      chapterId,
      resourceId: r2,
      query: 'fermentation lactique acide muscles',
    });
    assert.ok(formattedPassage);
    assert.equal(formattedPassage.sectionId, 'section-0-fermentation');
    assert.equal(formattedPassage.resourceTitle, 'Cours respiration');

    // Ressource à la corbeille : périmètre restreint vide, aucun repli sur le chapitre.
    db.prepare('UPDATE resources SET deleted_at = ? WHERE id = ?').run('2026-01-01T00:00:00.000Z', r1);
    assert.equal(createPassageIndex(db, { chapterId, resourceId: r1 }).total, 0);
    assert.equal(
      findCoursePassage(db, { chapterId, resourceId: r1, query: 'photosynthèse glucose lumière' }),
      null,
    );
    const afterTrash = createPassageIndex(db, { chapterId });
    assert.ok(afterTrash.candidates.every((entry) => entry.resourceId !== r1));
    assert.ok(afterTrash.candidates.some((entry) => entry.resourceId === r2));
  } finally {
    db.close();
  }
});

test('quiz : passage du cours sur erreur révélée uniquement (immédiat, fin de série, sans passage, périmètre)', async (t) => {
  const ctx = await startTestServer();
  const mock = await setupMockAi(t, { ctx });
  try {
    const { chapterId } = await createLibraryFixture(ctx, { chapter: 'Suites' });
    const resource = await createPasteResource(ctx, chapterId, {
      title: 'Cours suites',
      content: QUIZ_COURSE,
    });
    const photosynthese = await createPasteResource(ctx, chapterId, {
      title: 'Cours photosynthèse',
      content: PHOTOSYNTHESE_COURSE,
    });

    // ── Correction immédiate ───────────────────────────────────────────
    mock.json('openrouter', quizPayload());
    const created = await api(ctx, 'POST', `/api/chapters/${chapterId}/quiz-sessions`, {
      json: {
        kind: 'qcm',
        resourceIds: [resource.id],
        questionCount: 5,
        difficulty: 'medium',
        feedbackMode: 'immediate',
      },
    });
    assert.equal(created.status, 201, created.text);
    const session = created.data;

    const wrong = await api(ctx, 'POST', `/api/quiz-sessions/${session.id}/questions/0/answer`, {
      json: { answer: 1 },
    });
    assert.equal(wrong.status, 200, wrong.text);
    assert.equal(wrong.data.feedback.correct, false);
    const passage = wrong.data.feedback.coursePassage;
    assert.ok(passage, 'un passage doit être proposé sur une erreur');
    assert.equal(passage.resourceId, resource.id);
    assert.equal(passage.resourceTitle, 'Cours suites');
    assert.equal(passage.sectionTitle, 'Définition de la suite géométrique');
    assert.equal(passage.sectionId, 'section-0-definition-de-la-suite-geometrique');
    assert.ok(passage.excerpt.length > 0 && passage.excerpt.length <= 330);
    assert.ok(passage.highlight.length > 0 && passage.highlight.length <= 96);
    assert.match(passage.excerpt.toLowerCase(), /raison|géométrique|multipliant/);

    // Bonne réponse : aucun passage.
    const good = await api(ctx, 'POST', `/api/quiz-sessions/${session.id}/questions/1/answer`, {
      json: { answer: 0 },
    });
    assert.equal(good.status, 200, good.text);
    assert.equal(good.data.feedback.correct, true);
    assert.equal('coursePassage' in good.data.feedback, false);

    // Mauvaise réponse dont le thème n'existe pas dans le cours : aucun passage (pas de `null`).
    const offTopic = await api(ctx, 'POST', `/api/quiz-sessions/${session.id}/questions/2/answer`, {
      json: { answer: 1 },
    });
    assert.equal(offTopic.status, 200, offTopic.text);
    assert.equal(offTopic.data.feedback.correct, false);
    assert.equal('coursePassage' in offTopic.data.feedback, false);

    const detail = await api(ctx, 'GET', `/api/quiz-sessions/${session.id}`);
    assert.equal(detail.status, 200, detail.text);
    assert.deepEqual(detail.data.questions[0].feedback.coursePassage, passage);
    assert.equal('coursePassage' in detail.data.questions[1].feedback, false);
    assert.equal('coursePassage' in detail.data.questions[2].feedback, false);

    // ── Correction en fin de série ─────────────────────────────────────
    mock.json('openrouter', quizPayload());
    const endCreated = await api(ctx, 'POST', `/api/chapters/${chapterId}/quiz-sessions`, {
      json: {
        kind: 'qcm',
        resourceIds: [resource.id],
        questionCount: 5,
        difficulty: 'medium',
        feedbackMode: 'end',
      },
    });
    assert.equal(endCreated.status, 201, endCreated.text);
    const endSession = endCreated.data;

    const hiddenAnswer = await api(ctx, 'POST', `/api/quiz-sessions/${endSession.id}/questions/0/answer`, {
      json: { answer: 1 },
    });
    assert.equal(hiddenAnswer.status, 200, hiddenAnswer.text);
    assert.deepEqual(hiddenAnswer.data.feedback, { revealed: false });

    const hiddenDetail = await api(ctx, 'GET', `/api/quiz-sessions/${endSession.id}`);
    assert.equal(hiddenDetail.status, 200, hiddenDetail.text);
    assert.deepEqual(hiddenDetail.data.questions[0].feedback, { revealed: false });

    const completed = await api(ctx, 'POST', `/api/quiz-sessions/${endSession.id}/complete`);
    assert.equal(completed.status, 200, completed.text);
    assert.equal(completed.data.status, 'completed');
    const revealedWrong = completed.data.questions[0].feedback;
    assert.equal(revealedWrong.revealed, true);
    assert.equal(revealedWrong.answered, true);
    assert.equal(revealedWrong.correct, false);
    assert.equal(revealedWrong.coursePassage.sectionId, 'section-0-definition-de-la-suite-geometrique');
    // Question non répondue : jamais de passage, même en fin de série.
    const revealedUnanswered = completed.data.questions[1].feedback;
    assert.equal(revealedUnanswered.revealed, true);
    assert.equal(revealedUnanswered.answered, false);
    assert.equal('coursePassage' in revealedUnanswered, false);

    // ── Périmètre restreint à la ressource source de la question ───────
    mock.json('openrouter', photosyntheseQuizPayload());
    const scopedCreated = await api(ctx, 'POST', `/api/chapters/${chapterId}/quiz-sessions`, {
      json: {
        kind: 'qcm',
        resourceIds: [resource.id],
        questionCount: 5,
        difficulty: 'medium',
        feedbackMode: 'immediate',
      },
    });
    assert.equal(scopedCreated.status, 201, scopedCreated.text);
    const scopedSession = scopedCreated.data;
    const scopedWrong = await api(ctx, 'POST', `/api/quiz-sessions/${scopedSession.id}/questions/0/answer`, {
      json: { answer: 1 },
    });
    assert.equal(scopedWrong.status, 200, scopedWrong.text);
    assert.equal(scopedWrong.data.feedback.correct, false);
    assert.equal(
      'coursePassage' in scopedWrong.data.feedback,
      false,
      'la question issue de « Cours suites » ne doit pas emprunter le passage de « Cours photosynthèse »',
    );

    // Ressource source supprimée : pas de repli sur l'autre ressource du chapitre.
    const deleted = await api(ctx, 'DELETE', `/api/resources/${resource.id}`);
    assert.equal(deleted.status, 204, deleted.text);
    const afterDelete = await api(ctx, 'GET', `/api/quiz-sessions/${scopedSession.id}`);
    assert.equal(afterDelete.status, 200, afterDelete.text);
    assert.equal('coursePassage' in afterDelete.data.questions[0].feedback, false);
    assert.ok(photosynthese.id > 0);
  } finally {
    await ctx.stop();
  }
});

test('révision guidée : passage du cours joint à une réponse fausse', async (t) => {
  const ctx = await startTestServer();
  const mock = await setupMockAi(t, { ctx });
  try {
    const { chapterId } = await createLibraryFixture(ctx, { chapter: 'Suites' });
    const resource = await createPasteResource(ctx, chapterId, {
      title: 'Cours suites',
      content: QUIZ_COURSE,
    });

    mock.json('openrouter', quizPayload());
    const created = await api(ctx, 'POST', `/api/chapters/${chapterId}/quiz-sessions`, {
      json: {
        kind: 'qcm',
        resourceIds: [resource.id],
        questionCount: 5,
        difficulty: 'medium',
        feedbackMode: 'immediate',
      },
    });
    assert.equal(created.status, 201, created.text);
    const quizWrong = await api(ctx, 'POST', `/api/quiz-sessions/${created.data.id}/questions/0/answer`, {
      json: { answer: 1 },
    });
    assert.equal(quizWrong.status, 200, quizWrong.text);
    const quizPassage = quizWrong.data.feedback.coursePassage;
    assert.ok(quizPassage);

    const plan = await api(ctx, 'GET', '/api/review/today');
    assert.equal(plan.status, 200, plan.text);
    const item = plan.data.items.find((entry) => entry.questionId === created.data.questions[0].questionId);
    assert.ok(item, 'la question manquée doit entrer dans le plan de révision');

    const reviewWrong = await api(ctx, 'POST', `/api/review/items/${item.id}/answer`, {
      json: { answer: 1 },
    });
    assert.equal(reviewWrong.status, 200, reviewWrong.text);
    assert.equal(reviewWrong.data.correct, false);
    assert.deepEqual(reviewWrong.data.feedback.coursePassage, quizPassage);
    assert.equal(
      reviewWrong.data.feedback.coursePassage.sectionId,
      'section-0-definition-de-la-suite-geometrique',
    );
  } finally {
    await ctx.stop();
  }
});

test('exercices : passages par erreur sans modifier grading, dédoublonnage par section', async (t) => {
  const ctx = await startTestServer();
  const mock = await setupMockAi(t, { ctx });
  try {
    const { chapterId } = await createLibraryFixture(ctx, { chapter: 'Suites' });
    const resource = await createPasteResource(ctx, chapterId, {
      title: 'Cours suites',
      content: EXERCISE_COURSE,
    });

    mock.json('openrouter', {
      title: 'Étude d’une suite géométrique',
      statement:
        'On considère une suite géométrique de raison 3 et de premier terme 2. Calculer les termes puis la somme des premiers termes.',
    });
    const created = await api(ctx, 'POST', `/api/chapters/${chapterId}/exercises`, {
      json: { difficulty: 'medium', resourceIds: [resource.id] },
    });
    assert.equal(created.status, 201, created.text);
    const exercise = created.data;

    const payload = gradingPayload();
    mock.json('openrouter', payload);
    const submitted = await api(ctx, 'POST', `/api/exercises/${exercise.id}/submissions`, {
      json: { answerText: 'La raison vaut 3 et la somme vaut 40.' },
    });
    assert.equal(submitted.status, 201, submitted.text);
    const submission = submitted.data.submission;

    // La correction elle-même n'est jamais polluée par les passages.
    assert.deepEqual(submission.grading, payload);
    assert.equal('coursePassage' in submission.grading, false);
    const dbRow = ctx.db.prepare('SELECT grading_json FROM exercise_submissions WHERE id = ?').get(submission.id);
    assert.deepEqual(JSON.parse(dbRow.grading_json), payload);

    assert.ok(Array.isArray(submission.coursePassages));
    assert.equal(submission.coursePassages.length, 2);
    const first = submission.coursePassages.find((entry) => entry.errorIndex === 0);
    const second = submission.coursePassages.find((entry) => entry.errorIndex === 2);
    assert.ok(first, 'première erreur ancrée');
    assert.ok(second, 'erreur sur la somme ancrée');
    assert.equal(first.resourceId, resource.id);
    assert.equal(first.resourceTitle, 'Cours suites');
    assert.equal(first.sectionId, 'section-0-raison-et-definition');
    assert.equal(second.sectionId, 'section-1-somme-des-termes');
    assert.ok(first.excerpt.length > 0 && first.excerpt.length <= 330);
    assert.ok(first.highlight.length > 0 && first.highlight.length <= 96);
    // Erreur 1 (même section que l'erreur 0) dédoublonnée, erreur 3 absorbée par la même section.
    assert.equal(submission.coursePassages.some((entry) => entry.errorIndex === 1), false);
    assert.equal(submission.coursePassages.some((entry) => entry.errorIndex === 3), false);

    const detail = await api(ctx, 'GET', `/api/exercises/${exercise.id}`);
    assert.equal(detail.status, 200, detail.text);
    assert.equal(detail.data.submissions.length, 1);
    assert.deepEqual(detail.data.submissions[0].grading, payload);
    assert.deepEqual(detail.data.submissions[0].coursePassages, submission.coursePassages);

    // Exercice sans erreur : tableau vide, pas de passage.
    mock.json('openrouter', {
      grade: 20,
      bareme: [{ critere: 'Tout', points: 20, attribues: 20, commentaire: 'Parfait.' }],
      pointsJustes: ['Tout est juste.'],
      erreurs: [],
      methodeAttendue: 'Méthode correcte.',
      corrige: 'Corrigé correct.',
    });
    const perfect = await api(ctx, 'POST', `/api/exercises/${exercise.id}/submissions`, {
      json: { answerText: 'Réponse parfaite.' },
    });
    assert.equal(perfect.status, 201, perfect.text);
    assert.deepEqual(perfect.data.submission.coursePassages, []);
    assert.equal('coursePassages' in perfect.data.submission.grading, false);
    const refreshed = await api(ctx, 'GET', `/api/exercises/${exercise.id}`);
    assert.deepEqual(refreshed.data.submissions[0].coursePassages, []);
  } finally {
    await ctx.stop();
  }
});
