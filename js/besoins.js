/*
 * Calcul des besoins en heures à partir des enjeux du jour :
 *  - CA prévu et montant commandé  -> heures de Vente
 *  - Passages caisse               -> heures de Caisse
 *  - Heures fixes                  -> Logistique / autres postes
 * Les heures sont réparties sur la journée selon un profil de fréquentation, par créneau de 30 min.
 */
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && module.exports;
  const D = isNode ? require('./dates.js') : root.PL.dates;

  const PAS = 30; // minutes par créneau

  /** Profils de fréquentation par défaut (poids par heure pleine, de 0h à 23h). */
  const PROFIL_SEMAINE = [0, 0, 0, 0, 0, 0, 0, 1, 2, 4, 6, 8, 8, 6, 6, 7, 8, 9, 9, 7, 4, 1, 0, 0];
  const PROFIL_SAMEDI = [0, 0, 0, 0, 0, 0, 0, 1, 3, 6, 9, 10, 9, 8, 9, 10, 10, 10, 9, 7, 4, 1, 0, 0];
  const PROFIL_DIMANCHE = [0, 0, 0, 0, 0, 0, 0, 1, 3, 7, 10, 10, 8, 6, 6, 7, 7, 6, 5, 3, 1, 0, 0, 0];

  function parametresParDefaut() {
    return {
      nom: 'Mon magasin',
      horaires: [
        { ouvert: true, debut: '09:00', fin: '20:00' },
        { ouvert: true, debut: '09:00', fin: '20:00' },
        { ouvert: true, debut: '09:00', fin: '20:00' },
        { ouvert: true, debut: '09:00', fin: '20:00' },
        { ouvert: true, debut: '09:00', fin: '20:00' },
        { ouvert: true, debut: '09:00', fin: '20:00' },
        { ouvert: true, debut: '09:30', fin: '13:00' }
      ],
      ouvertureFeries: false,
      ratios: {
        caParHeureVente: 600,         // € de CA par heure de vente planifiée
        commandeParHeure: 1500,       // € de montant commandé par heure de conseil
        passagesParHeureCaisse: 30    // passages caisse traités par heure d'hôte(sse) de caisse
      },
      effectifMin: { Vente: 2, Caisse: 1, Logistique: 0 },
      heuresFixesJour: { Logistique: 0 },
      fenetreLogistique: { debut: '06:00', fin: '12:00' },
      pauseRepas: 60,
      postes: ['Vente', 'Caisse', 'Logistique'],
      profils: { semaine: PROFIL_SEMAINE.slice(), samedi: PROFIL_SAMEDI.slice(), dimanche: PROFIL_DIMANCHE.slice() }
    };
  }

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

  /** Heures nécessaires (en minutes) par poste pour une journée, avant application des minimums. */
  function heuresNecessaires(state, dateIso) {
    const b = (state.besoins || {})[dateIso] || {};
    const r = state.parametres.ratios;
    const res = {};
    const vente = (Number(b.ca) || 0) / (r.caParHeureVente || 1) + (Number(b.commande) || 0) / (r.commandeParHeure || 1);
    res.Vente = Math.round(vente * 60);
    res.Caisse = Math.round(((Number(b.passages) || 0) / (r.passagesParHeureCaisse || 1)) * 60);
    Object.entries(state.parametres.heuresFixesJour || {}).forEach(([poste, h]) => { res[poste] = (res[poste] || 0) + Math.round(Number(h || 0) * 60); });
    return res;
  }

  /**
   * Besoin par créneau de 30 min : { creneaux: [minutesDebut...], postes: { Vente: [personnes...] }, totalMinutes: {Vente: n} }
   */
  function besoinJour(state, dateIso) {
    const h = horairesJour(state, dateIso);
    const out = { date: dateIso, ouvert: h.ouvert, debut: h.debut, fin: h.fin, creneaux: [], postes: {}, heures: {}, totalMinutes: {} };
    if (!h.ouvert) return out;
    const p = state.parametres;
    const fl = p.fenetreLogistique || { debut: '06:00', fin: '12:00' };
    const debutJ = Math.min(h.debut, D.toMin(fl.debut));
    const finJ = h.fin;
    for (let m = debutJ; m < finJ; m += PAS) out.creneaux.push(m);
    out.debutJournee = debutJ;
    const heures = heuresNecessaires(state, dateIso);
    out.heures = heures;
    const profil = profilJour(state, dateIso);
    (p.postes || ['Vente', 'Caisse']).forEach(poste => {
      const arr = out.creneaux.map(() => 0);
      const total = heures[poste] || 0;
      const estLog = poste === 'Logistique';
      const lo = estLog ? D.toMin(fl.debut) : h.debut, hi = estLog ? D.toMin(fl.fin) : h.fin;
      const poids = out.creneaux.map(m => (m >= lo && m < hi) ? (estLog ? 1 : (profil[Math.floor(m / 60)] || 0)) : 0);
      const somme = poids.reduce((a, b) => a + b, 0);
      if (somme > 0 && total > 0) poids.forEach((w, i) => { arr[i] = total * w / somme / PAS; });
      const min = (p.effectifMin || {})[poste] || 0;
      if (min > 0) out.creneaux.forEach((m, i) => { if (m >= h.debut && m < h.fin) arr[i] = Math.max(arr[i], min); });
      out.postes[poste] = arr.map(x => Math.round(x * 100) / 100);
      out.totalMinutes[poste] = Math.round(out.postes[poste].reduce((a, b) => a + b, 0) * PAS);
    });
    return out;
  }

  /** Couverture planifiée par créneau et par poste pour une journée (index du jour dans la semaine). */
  function couvertureJour(state, lundi, jour, besoin) {
    const R = isNode ? require('./rules.js') : root.PL.regles;
    const cov = {};
    Object.keys(besoin.postes).forEach(p => { cov[p] = besoin.creneaux.map(() => 0); });
    const plan = state.plannings[lundi] || {};
    (state.collaborateurs || []).forEach(c => {
      const sem = plan[c.id];
      if (!sem) return;
      const e = sem[jour];
      if (!e || e.type !== 'T' || !e.debut || !e.fin) return;
      const poste = e.poste || c.poste;
      if (!cov[poste]) return;
      ajouterCouverture(cov[poste], besoin.creneaux, e);
    });
    return cov;
  }

  function ajouterCouverture(arr, creneaux, e, signe) {
    const s = signe || 1;
    const deb = D.toMin(e.debut), fin = D.toMin(e.fin);
    const pd = e.pauseDebut ? D.toMin(e.pauseDebut) : null, pf = e.pauseFin ? D.toMin(e.pauseFin) : null;
    creneaux.forEach((m, i) => {
      const a = Math.max(m, deb), b = Math.min(m + PAS, fin);
      let dur = Math.max(0, b - a);
      if (pd != null && pf != null) dur -= Math.max(0, Math.min(b, pf) - Math.max(a, pd));
      if (dur > 0) arr[i] += s * dur / PAS;
    });
  }

  const api = { PAS, parametresParDefaut, horairesJour, heuresNecessaires, besoinJour, couvertureJour, ajouterCouverture, profilJour };
  root.PL = Object.assign(root.PL || {}, { besoins: api });
  if (isNode) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
