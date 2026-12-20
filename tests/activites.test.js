const test = require('node:test');
const assert = require('node:assert');
const D = require('../js/dates.js');
const R = require('../js/rules.js');
const S = require('../js/store.js');
const G = require('../js/generator.js');
const B = require('../js/besoins.js');

test('une journée peut enchaîner plusieurs activités', () => {
  const e = R.completer({ type: 'T', segments: [
    { debut: '09:00', fin: '11:00', act: 'VEN' }, { debut: '11:00', fin: '12:30', act: 'CAI' },
    { debut: '13:30', fin: '17:00', act: 'VEN' }] });
  assert.strictEqual(e.debut, '09:00');
  assert.strictEqual(e.fin, '17:00');
  assert.strictEqual(e.pauseDebut, '12:30');
  assert.strictEqual(e.pauseFin, '13:30');
  assert.strictEqual(e.nbCoupures, 1);
  assert.strictEqual(R.effectif(e), 7 * 60);
});

test('les segments contigus de même activité sont fusionnés', () => {
  const e = R.completer({ type: 'T', segments: [{ debut: '09:00', fin: '10:00', act: 'VEN' }, { debut: '10:00', fin: '12:00', act: 'VEN' }] });
  assert.strictEqual(e.segments.length, 1);
});

test('deux interruptions dans la journée : erreur', () => {
  const s = S.etatVide();
  s.collaborateurs = [{ id: 'c1', nom: 'X', activite: 'VEN', contratH: 35, type: 'module', actif: true }];
  const j = () => R.completer({ type: 'T', segments: [{ debut: '09:00', fin: '12:00', act: 'VEN' }, { debut: '13:00', fin: '19:00', act: 'VEN' }] });
  const trou = R.completer({ type: 'T', segments: [{ debut: '08:00', fin: '11:00', act: 'VEN' }, { debut: '12:00', fin: '14:00', act: 'MIS' }, { debut: '15:00', fin: '18:00', act: 'VEN' }] });
  s.plannings['2027-03-01'] = { c1: [trou, j(), j(), j(), j(), null, null] };
  assert.ok(R.validerSemaine(s, '2027-03-01').some(a => a.niveau === 'erreur' && a.regle === 'Coupure' && a.jour === 0));
});

test('le besoin est calculé par activité, avec une part pour partager une source', () => {
  const s = S.etatVide();
  s.parametres.activites.push({ code: 'VDE', libelle: 'Vente découpe', couleur: '#8bc34a', source: 'ca', part: 25, effectifMin: 0 });
  s.parametres.activites.find(a => a.code === 'VEN').part = 75;
  s.besoins['2027-03-01'] = { ca: 6000, commande: 0, passages: 60 };
  const h = B.heuresNecessaires(s, '2027-03-01');
  assert.strictEqual(h.VEN, 450); // 10 h x 75 %
  assert.strictEqual(h.VDE, 150);
  assert.strictEqual(h.CAI, 120);
});

test('le générateur répartit les activités selon les compétences', () => {
  const s = S.demo('2027-01-04');
  s.plannings['2027-01-04'] = G.generer(s, '2027-01-04').plan;
  const acts = new Set();
  s.collaborateurs.forEach(c => s.plannings['2027-01-04'][c.id].forEach(e => R.segmentsDe(e, c).forEach(sg => {
    acts.add(sg.act);
    assert.ok(c.competences.includes(sg.act) || sg.act === 'FOR', c.nom + ' affecté à ' + sg.act);
  })));
  assert.ok(acts.has('VEN') && acts.has('CAI') && acts.has('LOG'));
});

test('5 semaines d\'avance : génération en une fois et horizon', () => {
  const s = S.demo('2027-01-04');
  const r = G.genererPlusieurs(s, '2027-01-04', 5);
  assert.strictEqual(r.faits.length, 5);
  assert.strictEqual(G.horizon(s, '2027-01-04'), '2027-02-01');
  // une 2e passe ne réécrit pas les semaines existantes
  assert.strictEqual(G.genererPlusieurs(s, '2027-01-04', 5).faits.length, 0);
});

test('les données de la version précédente sont converties', () => {
  const v1 = { version: 1, parametres: { postes: ['Vente', 'Caisse', 'Logistique'], effectifMin: { Vente: 3 }, heuresFixesJour: { Logistique: 5 } },
    collaborateurs: [{ id: 'a', nom: 'A', poste: 'Caisse', contratH: 35, type: 'module' }],
    plannings: { '2027-03-01': { a: [{ type: 'T', debut: '09:00', fin: '17:00', pauseDebut: '12:00', pauseFin: '13:00', poste: 'Caisse' }, null, null, null, null, null, null] } } };
  const s = S.normaliser(v1);
  assert.strictEqual(s.collaborateurs[0].activite, 'CAI');
  assert.strictEqual(s.parametres.activites.find(a => a.code === 'VEN').effectifMin, 3);
  assert.strictEqual(s.parametres.activites.find(a => a.code === 'LOG').heuresFixes, 5);
  const segs = R.segmentsDe(s.plannings['2027-03-01'].a[0], s.collaborateurs[0]);
  assert.deepStrictEqual(segs.map(x => x.act), ['CAI', 'CAI']);
});
