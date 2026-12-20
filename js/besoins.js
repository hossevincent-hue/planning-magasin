/*
 * Activités et besoins.
 * Chaque activité (Vente, Caisse, Logistique, Formation, Mission…) est paramétrable :
 *  - source "ca"       : part des heures issues du CA prévu et du montant commandé
 *  - source "passages" : part des heures issues des passages caisse
 *  - source "fixe"     : heures fixes par jour dans une fenêtre horaire
 *  - source "aucune"   : pas de besoin calculé (formation, mission, réunion…)
 * Le besoin est réparti par créneau de 15 min selon un profil de fréquentation.
 */
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && module.exports;
  const D = isNode ? require('./dates.js') : root.PL.dates;

  const PAS = 15; // minutes par créneau

  const PROFIL_SEMAINE = [0, 0, 0, 0, 0, 0, 0, 1, 2, 4, 6, 8, 8, 6, 6, 7, 8, 9, 9, 7, 4, 1, 0, 0];
  const PROFIL_SAMEDI = [0, 0, 0, 0, 0, 0, 0, 1, 3, 6, 9, 10, 9, 8, 9, 10, 10, 10, 9, 7, 4, 1, 0, 0];
  const PROFIL_DIMANCHE = [0, 0, 0, 0, 0, 0, 0, 1, 3, 7, 10, 10, 8, 6, 6, 7, 7, 6, 5, 3, 1, 0, 0, 0];

  const SOURCES = { ca: 'CA + montant commandé', passages: 'Passages caisse', fixe: 'Heures fixes par jour', aucune: 'Aucun besoin calculé' };

  function activitesParDefaut() {
    return [
      { code: 'VEN', libelle: 'Vente', couleur: '#1f7a35', source: 'ca', part: 100, effectifMin: 2, heuresFixes: 0, debut: '', fin: '' },
      { code: 'CAI', libelle: 'Caisse', couleur: '#0f6f8f', source: 'passages', part: 100, effectifMin: 1, heuresFixes: 0, debut: '', fin: '' },
      { code: 'LOG', libelle: 'Logistique', couleur: '#6b4fa8', source: 'fixe', part: 100, effectifMin: 0, heuresFixes: 0, debut: '06:00', fin: '12:00' },
      { code: 'MER', libelle: 'Mise en rayon', couleur: '#c2410c', source: 'fixe', part: 100, effectifMin: 0, heuresFixes: 0, debut: '07:00', fin: '10:00' },
      { code: 'FOR', libelle: 'Formation', couleur: '#0e9aa7', source: 'aucune', part: 100, effectifMin: 0, heuresFixes: 0, debut: '', fin: '' },
      { code: 'MIS', libelle: 'Mission / projet', couleur: '#c026a3', source: 'aucune', part: 100, effectifMin: 0, heuresFixes: 0, debut: '', fin: '' }
    ];
  }

  function parametresParDefaut() {
    return {
      nom: 'Mon magasin',
      horaires: [
        { ouvert: true, debut: '09:00', fin: '20:00' }, { ouvert: true, debut: '09:00', fin: '20:00' },
        { ouvert: true, debut: '09:00', fin: '20:00' }, { ouvert: true, debut: '09:00', fin: '20:00' },
        { ouvert: true, debut: '09:00', fin: '20:00' }, { ouvert: true, debut: '09:00', fin: '20:00' },
        { ouvert: true, debut: '09:30', fin: '13:00' }
      ],
      ouvertureFeries: false,
      ratios: { caParHeureVente: 600, commandeParHeure: 1500, passagesParHeureCaisse: 30 },
      activites: activitesParDefaut(),
      pauseRepas: 60,
      avanceSemaines: 5,
      vueDebut: '06:00', vueFin: '22:00',
      profils: { semaine: PROFIL_SEMAINE.slice(), samedi: PROFIL_SAMEDI.slice(), dimanche: PROFIL_DIMANCHE.slice() }
    };
  }

  function activites(state) { return state.parametres.activites || []; }
  function activite(state, code) { return activites(state).find(a => a.code === code) || { code, libelle: code, couleur: '#64748b', source: 'aucune' }; }
  /** Activités pour lesquelles un besoin est calculé. */
  function activitesAvecBesoin(state) { return activites(state).filter(a => a.source !== 'aucune'); }

  function horairesJour(state, dateIso) {
    const p = state.parametres;
    const wd = D.weekday(dateIso);
    const h = p.horaires[wd];
    const ferie = !!D.joursFeries(Number(dateIso.slice(0, 4)))[dateIso];
    const ex = (state.ouverturesExceptionnelles || {})[dateIso];
    if (ex) return { ouvert: ex.ouvert !== false, debut: D.toMin(ex.debut || h.debut), fin: D.toMin(ex.fin || h.fin), ferie };
    if (!h || !h.ouvert) return { ouvert: false, ferie };
    if (ferie && !p.ouvertureFeries) return { ouvert: false, ferie };
    return { ouvert: true, debut: D.toMin(h.debut), fin: D.toMin(h.fin), ferie };
  }

  function profilJour(state, dateIso) {
    const wd = D.weekday(dateIso);
    const pr = state.parametres.profils;
    return wd === 6 ? pr.dimanche : wd === 5 ? pr.samedi : pr.semaine;
  }

  /** Fenêtre de travail d'une activité un jour donné (minutes). */
  function fenetre(a, h) {
    if (a.source === 'fixe' && a.debut && a.fin) return [D.toMin(a.debut), D.toMin(a.fin)];
    return [h.debut, h.fin];
  }

  /** Heures nécessaires (minutes) par code d'activité pour une journée, avant minimums. */
  function heuresNecessaires(state, dateIso) {
    const b = (state.besoins || {})[dateIso] || {};
    const r = state.parametres.ratios;
    const base = {
      ca: ((Number(b.ca) || 0) / (r.caParHeureVente || 1) + (Number(b.commande) || 0) / (r.commandeParHeure || 1)) * 60,
      passages: ((Number(b.passages) || 0) / (r.passagesParHeureCaisse || 1)) * 60
    };
    const res = {};
    activitesAvecBesoin(state).forEach(a => {
      if (a.source === 'fixe') res[a.code] = Math.round((Number(a.heuresFixes) || 0) * 60);
      else res[a.code] = Math.round((base[a.source] || 0) * (a.part == null ? 100 : Number(a.part)) / 100);
    });
    return res;
  }

  /**
   * Besoin par créneau : { creneaux: [minutes...], postes: { CODE: [personnes...] }, totalMinutes: { CODE: n } }
   */
  function besoinJour(state, dateIso) {
    const h = horairesJour(state, dateIso);
    const out = { date: dateIso, ouvert: h.ouvert, debut: h.debut, fin: h.fin, creneaux: [], postes: {}, heures: {}, totalMinutes: {} };
    if (!h.ouvert) return out;
    const acts = activitesAvecBesoin(state);
    let debutJ = h.debut, finJ = h.fin;
    acts.forEach(a => { const [lo, hi] = fenetre(a, h); if ((Number(a.heuresFixes) || 0) > 0 || a.source !== 'fixe') { debutJ = Math.min(debutJ, lo); finJ = Math.max(finJ, hi); } });
    for (let m = debutJ; m < finJ; m += PAS) out.creneaux.push(m);
    out.debutJournee = debutJ; out.finJournee = finJ;
    const heures = heuresNecessaires(state, dateIso);
    out.heures = heures;
    const profil = profilJour(state, dateIso);
    acts.forEach(a => {
      const arr = out.creneaux.map(() => 0);
      const total = heures[a.code] || 0;
      const [lo, hi] = fenetre(a, h);
      const plat = a.source === 'fixe';
      const poids = out.creneaux.map(m => (m >= lo && m < hi) ? (plat ? 1 : (profil[Math.floor(m / 60)] || 0)) : 0);
      const somme = poids.reduce((x, y) => x + y, 0);
      if (somme > 0 && total > 0) poids.forEach((w, i) => { arr[i] = total * w / somme / PAS; });
      const min = Number(a.effectifMin) || 0;
      if (min > 0) out.creneaux.forEach((m, i) => { if (m >= Math.max(lo, h.debut) && m < Math.min(hi, h.fin)) arr[i] = Math.max(arr[i], min); });
      out.postes[a.code] = arr.map(x => Math.round(x * 100) / 100);
      out.totalMinutes[a.code] = Math.round(out.postes[a.code].reduce((x, y) => x + y, 0) * PAS);
    });
    return out;
  }

  /** Ajoute (ou retire, signe = -1) un segment {debut, fin} à un tableau de couverture par créneau. */
  function ajouterSegment(arr, creneaux, seg, signe) {
    const s = signe || 1;
    const deb = D.toMin(seg.debut), fin = D.toMin(seg.fin);
    creneaux.forEach((m, i) => {
      const dur = Math.max(0, Math.min(m + PAS, fin) - Math.max(m, deb));
      if (dur > 0) arr[i] += s * dur / PAS;
    });
  }

  /** Couverture planifiée par créneau et par activité (toutes activités, y compris sans besoin). */
  function couvertureJour(state, lundi, jour, besoin) {
    const R = isNode ? require('./rules.js') : root.PL.regles;
    const cov = {};
    activites(state).forEach(a => { cov[a.code] = besoin.creneaux.map(() => 0); });
    const plan = state.plannings[lundi] || {};
    (state.collaborateurs || []).forEach(c => {
      const sem = plan[c.id];
      if (!sem) return;
      R.segmentsDe(sem[jour], c).forEach(sg => {
        if (!cov[sg.act]) cov[sg.act] = besoin.creneaux.map(() => 0);
        ajouterSegment(cov[sg.act], besoin.creneaux, sg);
      });
    });
    return cov;
  }

  const api = { PAS, SOURCES, parametresParDefaut, activitesParDefaut, activites, activite, activitesAvecBesoin, horairesJour, heuresNecessaires, besoinJour, couvertureJour, ajouterSegment, profilJour };
  root.PL = Object.assign(root.PL || {}, { besoins: api });
  if (isNode) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
