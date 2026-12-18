const test = require('node:test');
const assert = require('node:assert');
const D = require('../js/dates.js');
const R = require('../js/rules.js');
const S = require('../js/store.js');
const G = require('../js/generator.js');

const LUNDI = '2027-03-01';
const T = (debut, fin, pauseDebut = '', pauseFin = '', extra = {}) => Object.assign({ type: 'T', debut, fin, pauseDebut, pauseFin }, extra);
const jour = T('09:00', '17:00', '12:00', '13:00'); // 7h effectives

function etat(collab, semaine, precedente) {
  const s = S.etatVide();
  s.collaborateurs = [Object.assign({ id: 'c1', nom: 'Test', poste: 'Vente', contratH: 35, type: 'module', volontaireDimanche: false, actif: true }, collab)];
  s.plannings[LUNDI] = { c1: semaine };
  if (precedente) s.plannings[D.addDays(LUNDI, -7)] = { c1: precedente };
  return s;
}
const regles = (s, niveau = 'erreur') => R.validerSemaine(s, LUNDI).filter(a => a.niveau === niveau).map(a => a.regle);

test('une semaine standard de 35h sur 5 jours est conforme', () => {
  const s = etat({}, [jour, jour, jour, jour, jour, null, null]);
  assert.deepStrictEqual(regles(s), []);
  assert.deepStrictEqual(regles(s, 'alerte'), []);
});

test('amplitude supérieure à 12h', () => {
  const s = etat({}, [T('07:30', '20:00', '12:00', '13:00'), jour, jour, jour, null, null, null]);
  assert.ok(regles(s).includes('Amplitude'));
});

test('amplitude limitée à 8h quand on débute avant 7h', () => {
  const s = etat({}, [T('06:00', '15:00', '11:00', '12:00'), jour, jour, jour, jour, null, null]);
  assert.ok(regles(s, 'alerte').includes('Amplitude MER/HSC'));
});

test('repos quotidien de 11h', () => {
  const s = etat({}, [T('11:00', '20:00', '14:00', '15:00'), T('06:30', '14:30', '11:00', '12:00'), jour, jour, jour, null, null]);
  assert.ok(regles(s).includes('Repos quotidien'));
});

test('coupure : durée 30 min à 1h, départ entre 11h et 14h', () => {
  const s = etat({}, [T('09:00', '18:00', '12:00', '13:30'), T('09:00', '17:00', '15:00', '16:00'), jour, jour, jour, null, null]);
  assert.ok(regles(s).includes('Coupure'));
  assert.ok(regles(s, 'alerte').includes('Coupure repas'));
});

test('coupure jusqu\'à 2h sur demande du collaborateur', () => {
  const s = etat({}, [T('09:00', '18:30', '12:00', '13:30', { demandeCollab: true }), jour, jour, jour, jour, null, null]);
  assert.ok(!regles(s).includes('Coupure'));
});

test('dimanche sans volontariat', () => {
  const s = etat({}, [jour, jour, jour, jour, null, null, T('09:30', '13:00')]);
  assert.ok(regles(s).includes('Dimanche'));
});

test('dimanche travaillé : 2 repos du lundi au samedi', () => {
  const s = etat({ volontaireDimanche: true }, [jour, jour, jour, jour, jour, null, T('09:30', '13:00')]);
  assert.ok(regles(s).includes('Repos dimanche'));
});

test('plus de 6 jours consécutifs avec la semaine précédente', () => {
  const s = etat({ volontaireDimanche: true }, [jour, jour, jour, null, null, jour, jour], [null, null, jour, jour, jour, jour, jour]);
  assert.ok(regles(s).includes('Jours consécutifs'));
});

test('semaine au-delà de 44h et 48h', () => {
  const long = T('08:00', '19:00', '12:00', '13:00'); // 10h
  const s = etat({}, [long, long, long, long, long, null, null]);
  assert.ok(regles(s).includes('Durée hebdomadaire')); // 50h > 48h
  const j = T('08:00', '18:00', '12:00', '13:00'); // 9h -> 45h
  const s2 = etat({}, [j, j, j, j, j, null, null]);
  assert.ok(regles(s2).includes('Semaine haute'));
});

test('semaine haute de 43h : alerte, pas erreur', () => {
  const j = T('09:00', '18:00', '12:00', '12:24'); // 8h36
  const s = etat({}, [j, j, j, j, j, null, null]);
  assert.ok(regles(s, 'alerte').includes('Semaine haute'));
  assert.ok(!regles(s).includes('Semaine haute'));
});

test('temps partiel annualisé : +/- 10 % du contrat', () => {
  const s = etat({ type: 'partiel_annualise', contratH: 27 }, [jour, jour, jour, null, null, null, null]); // 21h
  assert.ok(regles(s).includes('Temps partiel annualisé'));
  const ok = etat({ type: 'partiel_annualise', contratH: 27 }, [jour, jour, jour, T('09:00', '15:00'), null, null, null]); // 27h
  assert.ok(!regles(ok).includes('Temps partiel annualisé'));
});

test('journée minimum 5h pour un annualisé', () => {
  const s = etat({ type: 'partiel_annualise', contratH: 27 }, [jour, jour, jour, T('09:00', '13:00'), T('14:00', '16:00'), null, null]);
  assert.ok(regles(s, 'alerte').includes('Durée de séquence'));
});

test('présence minimale sur 5 jours : 29h', () => {
  const j = T('09:00', '14:00'); // 5h
  const s = etat({}, [j, j, j, j, j, null, null]);
  assert.ok(regles(s, 'alerte').includes('Présence minimale'));
});

test('repos supplémentaires liés aux dimanches travaillés', () => {
  assert.strictEqual(R.reposSupDimanche(0), 0);
  assert.strictEqual(R.reposSupDimanche(8), 0.5);
  assert.strictEqual(R.reposSupDimanche(16), 1);
  assert.strictEqual(R.reposSupDimanche(26), 1.5);
});

test('jours fériés 2027', () => {
  const f = D.joursFeries(2027);
  assert.ok(f['2027-03-29']); // lundi de Pâques
  assert.ok(f['2027-05-06']); // Ascension
  assert.ok(f['2027-05-17']); // Pentecôte
});

test('génération sur 26 semaines : aucune erreur de règle', () => {
  const s = S.demo('2027-01-04');
  // enjeux sur 6 mois
  for (let k = 0; k < 26 * 7; k++) {
    const d = D.addDays('2027-01-04', k);
    if (!s.besoins[d]) s.besoins[d] = s.besoins[D.addDays('2027-01-04', k % 63)];
  }
  let l = '2027-01-04';
  const erreurs = [];
  for (let w = 0; w < 26; w++) {
    s.plannings[l] = G.generer(s, l).plan;
    R.validerSemaine(s, l).filter(a => a.niveau === 'erreur').forEach(a => erreurs.push(l + ' ' + a.regle + ' ' + a.message));
    l = D.addDays(l, 7);
  }
  assert.deepStrictEqual(erreurs, []);
  // garanties annuelles respectées sur le semestre
  s.collaborateurs.filter(c => c.type !== 'fin_semaine').forEach(c => {
    const cpt = R.compteursAnnuels(s, c, 2027);
    // le week-end du 2-3 janvier n'est pas saisi : il compte comme non travaillé
    assert.ok(cpt.weekendsParTrimestre[0] + 1 >= 2, c.nom + ' : week-ends T1 = ' + cpt.weekendsParTrimestre[0]);
    assert.ok(cpt.weekendsParTrimestre[1] >= 2, c.nom + ' : week-ends T2 = ' + cpt.weekendsParTrimestre[1]);
  });
});
