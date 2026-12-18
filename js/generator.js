/*
 * Génération automatique d'une semaine de planning.
 * Heuristique gloutonne qui respecte les règles de l'accord (contrôlées ensuite par validerSemaine) :
 *  1. Objectif d'heures par collaborateur (contrat modulé selon le besoin de la semaine et le compteur annuel)
 *  2. Choix des dimanches (volontaires, roulement équitable, 1 dimanche libre par mois, 12 par an)
 *  3. Choix des jours travaillés (5 jours, repos le même semaine qu'un dimanche travaillé, 6 jours consécutifs max,
 *     week-ends libres par trimestre, souhaits de repos)
 *  4. Placement des horaires sur les créneaux où le besoin restant est le plus fort
 *     (coupure repas entre 11h et 14h, amplitude max, repos quotidien de 11h)
 */
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && module.exports;
  const D = isNode ? require('./dates.js') : root.PL.dates;
  const R = isNode ? require('./rules.js') : root.PL.regles;
  const B = isNode ? require('./besoins.js') : root.PL.besoins;
  const RG = R.REGLES;

  const TYPES_ABSENCE_PLANNING = { CP: 'CP', MAL: 'MAL', RS: 'RS', ABS: 'ABS', S0: 'S0', F: 'F' };

  const arr15 = m => Math.round(m / 15) * 15;

  function absencesDuJour(state, collabId, dateIso) {
    return (state.absences || []).filter(a => a.collabId === collabId && a.debut <= dateIso && (a.fin || a.debut) >= dateIso);
  }

  /** Moyenne des besoins hebdomadaires connus (minutes, tous postes) pour calculer l'indice de charge. */
  function besoinHebdoMoyen(state, poste) {
    const parSemaine = {};
    Object.keys(state.besoins || {}).forEach(d => {
      const l = D.monday(d);
      const h = B.heuresNecessaires(state, d)[poste] || 0;
      parSemaine[l] = (parSemaine[l] || 0) + h;
    });
    const v = Object.values(parSemaine).filter(x => x > 0);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0;
  }

  function generer(state, lundi, options) {
    options = options || {};
    const dates = D.weekDates(lundi);
    const year = Number(lundi.slice(0, 4));
    const journal = [];
    const besoins = dates.map(d => B.besoinJour(state, d));
    // besoin restant (personnes par créneau) par jour et par poste
    const restant = besoins.map(b => { const o = {}; Object.entries(b.postes).forEach(([p, a]) => { o[p] = a.slice(); }); return o; });
    const ancien = state.plannings[lundi] || {};
    const lundiPrec = D.addDays(lundi, -7);
    const collabs = (state.collaborateurs || []).filter(c => c.actif !== false);
    const plan = {};

    // ---------- 1. Préparation : absences, entrées verrouillées, objectifs ----------
    const infos = collabs.map(c => {
      const sem = [null, null, null, null, null, null, null];
      const dispo = [true, true, true, true, true, true, true];
      const souhaitRepos = [false, false, false, false, false, false, false];
      const preference = [null, null, null, null, null, null, null];
      const verrous = [false, false, false, false, false, false, false];
      (c.joursReposSouhaites || []).forEach(j => { souhaitRepos[j] = true; });
      dates.forEach((d, i) => {
        const old = ancien[c.id] && ancien[c.id][i];
        if (options.conserverVerrouilles !== false && old && old.verrou) { sem[i] = Object.assign({}, old); verrous[i] = true; dispo[i] = false; return; }
        if (!besoins[i].ouvert) dispo[i] = false;
        absencesDuJour(state, c.id, d).forEach(a => {
          if (TYPES_ABSENCE_PLANNING[a.type]) {
            if (a.type === 'F') sem[i] = { type: 'F', debut: a.heureDebut || '09:00', fin: a.heureFin || '17:00', pauseDebut: a.heureDebut ? '' : '12:00', pauseFin: a.heureDebut ? '' : '13:00', note: a.note || 'Formation' };
            else sem[i] = { type: a.type, note: a.note || '', accordCollab: !!a.accordCollab };
            dispo[i] = false;
          } else if (a.type === 'INDISPO') dispo[i] = false;
          else if (a.type === 'SOUHAIT_REPOS') souhaitRepos[i] = true;
          else if (a.type === 'SOUHAIT_MATIN') preference[i] = 'matin';
          else if (a.type === 'SOUHAIT_APREM') preference[i] = 'apres-midi';
        });
        if (besoins[i].ouvert && R.estFerie(state, d) && !c.volontaireFerie && !c.volontaireDimanche && c.type !== 'fin_semaine') dispo[i] = false;
      });
      if (c.type === 'fin_semaine') { for (let i = 0; i < 4; i++) dispo[i] = false; }
      const semaineAZero = sem.some(e => e && e.type === 'S0');
      const absJours = sem.filter(e => e && R.estAbsence(e) && e.type !== 'S0').length;
      const joursForces = sem.filter(e => R.estTravaille(e)).length; // formations / verrous
      return { c, sem, dispo, souhaitRepos, preference, verrous, semaineAZero, absJours, joursForces };
    });

    // Indice de charge de la semaine par poste
    const indices = {};
    (state.parametres.postes || []).forEach(p => {
      const moy = besoinHebdoMoyen(state, p);
      const semaine = besoins.reduce((s, b) => s + (b.totalMinutes[p] || 0), 0);
      const brut = dates.reduce((s, d) => s + (B.heuresNecessaires(state, d)[p] || 0), 0);
      indices[p] = moy > 0 && brut > 0 ? brut / moy : 1;
      void semaine;
    });

    infos.forEach(inf => {
      const c = inf.c;
      const contrat = c.contratH * 60;
      if (inf.semaineAZero) { inf.objectif = 0; inf.nbJours = 0; return; }
      let obj;
      const idx = Math.max(0.5, Math.min(1.5, indices[c.poste] || 1));
      const cpt = R.compteursAnnuels(state, c, year, lundiPrec);
      if (c.type === 'partiel_annualise') {
        obj = contrat * Math.max(1 - RG.variationTempsPartielAnnualise, Math.min(1 + RG.variationTempsPartielAnnualise, idx));
      } else if (c.type === 'module') {
        obj = contrat * idx;
        // rattrapage doux du compteur annuel (écart / semaines restantes)
        if (cpt.semainesPlanifiees > 0) {
          const attendu = contrat * cpt.semainesPlanifiees - cpt.absences;
          const ecart = attendu - cpt.effectif;
          const semRest = Math.max(4, 52 - D.isoWeek(lundi));
          obj += Math.max(-180, Math.min(180, ecart / semRest));
        }
        obj = Math.max(RG.presenceMinParJours[5], Math.min(RG.semaineHauteMax, obj));
      } else {
        obj = contrat;
      }
      const ratio = Math.max(0, (5 - inf.absJours) / 5);
      obj = arr15(obj * ratio);
      // les heures déjà fixées (formations, verrous) sont déduites
      const fixe = inf.sem.reduce((s, e) => s + R.effectif(e), 0);
      inf.objectif = Math.max(0, obj - fixe);
      // nombre de jours
      const maxJours = Math.max(0, RG.joursTravaillesSemaine - inf.absJours - inf.joursForces);
      const dayMin = c.type === 'partiel_annualise' ? RG.dureeJourMinAnnualise : RG.dureeJourMin;
      let n = maxJours;
      if (c.type !== 'module') {
        while (n > 1 && (inf.objectif / n < Math.max(dayMin, 5 * 60) || (RG.presenceMinParJours[n] && inf.objectif < RG.presenceMinParJours[n] && inf.absJours === 0))) n--;
      }
      while (n > 0 && inf.objectif / n > RG.effectifJourMax - 60) { if (n >= maxJours) break; n++; }
      if (inf.objectif <= 0) n = 0;
      inf.nbJours = Math.min(n, inf.dispo.filter(Boolean).length);
    });

    // ---------- 2. Dimanche ----------
    const iDim = 6;
    const dimancheOuvert = besoins[iDim].ouvert;
    const dimancheChoisi = new Set();
    infos.forEach(inf => { inf.weekendLibreImpose = weekendLibreImpose(state, inf.c, dates, year); });
    if (dimancheOuvert) {
      const besoinDim = Object.values(besoins[iDim].totalMinutes).reduce((a, b) => a + b, 0);
      const candidats = infos.filter(inf => inf.dispo[iDim] && inf.nbJours > 0 && (inf.c.volontaireDimanche || inf.c.type === 'fin_semaine') && dimanchePossible(state, inf.c, dates, year) && !inf.weekendLibreImpose && !inf.souhaitRepos[iDim]);
      const cpts = new Map(candidats.map(inf => [inf.c.id, R.compteursAnnuels(state, inf.c, year, lundiPrec).dimanchesTravailles]));
      candidats.sort((a, b) => (a.c.type === 'fin_semaine' ? -1 : 0) - (b.c.type === 'fin_semaine' ? -1 : 0) || cpts.get(a.c.id) - cpts.get(b.c.id));
      const ouvertMin = besoins[iDim].fin - besoins[iDim].debut;
      let couvert = 0;
      const postesCouverts = {};
      for (const inf of candidats) {
        const poste = inf.c.poste;
        const besoinPoste = besoins[iDim].totalMinutes[poste] || 0;
        if (inf.c.type !== 'fin_semaine' && (postesCouverts[poste] || 0) >= besoinPoste) continue;
        if (couvert >= besoinDim && inf.c.type !== 'fin_semaine') break;
        dimancheChoisi.add(inf.c.id);
        const h = Math.min(ouvertMin, inf.c.souhaitDimanche === 'demi' ? 5 * 60 : RG.effectifJourMax);
        couvert += h; postesCouverts[poste] = (postesCouverts[poste] || 0) + h;
      }
      if (couvert < besoinDim) journal.push({ niveau: 'alerte', regle: 'Volontaires dimanche', message: `Dimanche ${D.fmtDate(dates[iDim])} : pas assez de volontaires pour couvrir le besoin (${D.fmtH(couvert)} / ${D.fmtH(besoinDim)}).` });
    }

    // ---------- 3. Choix des jours ----------
    const chargeJour = dates.map((d, i) => { const o = {}; Object.entries(besoins[i].totalMinutes).forEach(([p, v]) => { o[p] = v; }); return o; });
    // les collaborateurs les moins disponibles choisissent en premier
    const ordre = infos.slice().sort((a, b) => a.dispo.filter(Boolean).length - b.dispo.filter(Boolean).length);
    ordre.forEach(inf => {
      const c = inf.c;
      inf.jours = [];
      if (inf.nbJours <= 0) return;
      const travailleDim = dimancheChoisi.has(c.id);
      const candidats = [];
      for (let i = 0; i < 6; i++) if (inf.dispo[i]) candidats.push(i);
      if (c.type === 'fin_semaine') {
        // contrat fin de semaine : samedi / dimanche (puis vendredi) en priorité
        if (travailleDim) inf.jours.push(6);
        [5, 4].forEach(i => { if (inf.dispo[i] && inf.jours.length < inf.nbJours) inf.jours.push(i); });
      } else {
        let n = inf.nbJours;
        // dimanche travaillé => 2 jours de repos du lundi au samedi de la même semaine
        if (travailleDim) { inf.jours.push(6); n = Math.min(n - 1, 4 - inf.joursForces); }
        const score = i => {
          let s = chargeJour[i][c.poste] || 0;
          if (inf.souhaitRepos[i]) s -= 100000;
          if (inf.weekendLibreImpose && i === 5) s -= 1000000;
          return s;
        };
        const tri = candidats.slice().sort((a, b) => score(b) - score(a));
        for (const i of tri) { if (n <= 0) break; if (inf.weekendLibreImpose && i === 5) continue; inf.jours.push(i); n--; }
        corrigerJoursConsecutifs(state, lundiPrec, inf, candidats);
      }
      inf.jours.sort((a, b) => a - b);
      const parJour = inf.jours.length ? inf.objectif / inf.jours.length : 0;
      inf.jours.forEach(i => { chargeJour[i][c.poste] = (chargeJour[i][c.poste] || 0) - parJour; });
      if (inf.jours.length < inf.nbJours) journal.push({ niveau: 'info', collabId: c.id, message: `${c.nom} : seulement ${inf.jours.length} jour(s) planifiable(s) sur ${inf.nbJours}.` });
    });

    // ---------- 4. Durées journalières ----------
    infos.forEach(inf => {
      const c = inf.c;
      inf.durees = {};
      if (!inf.jours.length) return;
      const dayMin = c.type === 'partiel_annualise' ? RG.dureeJourMinAnnualise : RG.dureeJourMin;
      const poids = inf.jours.map(i => Math.max(1, besoins[i].totalMinutes[c.poste] || 1));
      const sp = poids.reduce((a, b) => a + b, 0);
      const maxJ = i => {
        const b = besoins[i];
        let m = RG.effectifJourMax;
        if (i === 6 && c.souhaitDimanche === 'demi') m = Math.min(m, 5 * 60);
        const ouverture = (b.fin - (c.poste === 'Logistique' ? b.debutJournee : b.debut));
        return Math.min(m, ouverture - (ouverture > 6 * 60 ? 0 : 0));
      };
      // répartition lissée : moitié uniforme, moitié selon la charge
      const minJ = i => Math.min(dayMin, maxJ(i));
      let durees = inf.jours.map((i, k) => arr15(Math.max(minJ(i), Math.min(maxJ(i), inf.objectif / inf.jours.length * 0.5 + inf.objectif * poids[k] / sp * 0.5))));
      // ajuster la somme sur le jour le moins / le plus long
      let diff = inf.objectif - durees.reduce((a, b) => a + b, 0);
      for (let guard = 0; Math.abs(diff) >= 15 && guard < 400; guard++) {
        let best = -1;
        durees.forEach((d, j) => {
          const ok = diff > 0 ? d + 15 <= maxJ(inf.jours[j]) : d - 15 >= minJ(inf.jours[j]);
          if (!ok) return;
          if (best < 0 || (diff > 0 ? durees[j] < durees[best] : durees[j] > durees[best])) best = j;
        });
        if (best < 0) break;
        durees[best] += diff > 0 ? 15 : -15; diff += diff > 0 ? -15 : 15;
      }
      inf.jours.forEach((i, k) => { inf.durees[i] = durees[k]; });
    });

    // ---------- 5. Placement des horaires, jour par jour ----------
    for (let i = 0; i < 7; i++) {
      const b = besoins[i];
      if (!b.ouvert) continue;
      const aPlacer = infos.filter(inf => inf.durees && inf.durees[i]).sort((a, z) => z.durees[i] - a.durees[i]);
      // les entrées verrouillées / formations déjà présentes consomment le besoin
      infos.forEach(inf => { const e = inf.sem[i]; if (e && e.type === 'T' && restant[i][e.poste || inf.c.poste]) B.ajouterCouverture(restant[i][e.poste || inf.c.poste], b.creneaux, e, -1); });
      aPlacer.forEach(inf => {
        const c = inf.c;
        const eff = inf.durees[i];
        const poste = c.poste;
        const besoinPoste = restant[i][poste] || b.creneaux.map(() => 0);
        const coupure = eff > 6 * 60 ? (state.parametres.pauseRepas || 60) : 0;
        const amp = eff + coupure;
        const ouvreA = poste === 'Logistique' ? b.debutJournee : b.debut;
        const fermeA = b.fin;
        // repos quotidien avec la veille
        const veille = i === 0 ? (R.semaineDe(state, lundiPrec, c.id)[6]) : (inf.sem[i - 1]);
        let debutMin = ouvreA;
        if (R.estTravaille(veille) && veille.fin) debutMin = Math.max(debutMin, D.toMin(veille.fin) + RG.reposQuotidienMin - 24 * 60);
        if (c.heureDebutMin) debutMin = Math.max(debutMin, D.toMin(c.heureDebutMin));
        let finMax = fermeA;
        if (c.heureFinMax) finMax = Math.min(finMax, D.toMin(c.heureFinMax));
        let best = null;
        for (let s = debutMin; s + amp <= finMax; s += 15) {
          const cands = coupure ? candidatsCoupure(s, s + amp, coupure, eff) : [null];
          for (const pd of cands) {
            if (s <= RG.heureDebutTot && amp > RG.amplitudeMaxDebutTot) continue;
            const e = { type: 'T', debut: D.toHHMM(s), fin: D.toHHMM(s + amp), pauseDebut: pd != null ? D.toHHMM(pd) : '', pauseFin: pd != null ? D.toHHMM(pd + coupure) : '' };
            let score = scorePlacement(besoinPoste, b.creneaux, e);
            if (inf.preference[i] === 'matin') score -= (s - ouvreA) / 60;
            if (inf.preference[i] === 'apres-midi') score -= (finMax - (s + amp)) / 60;
            if (!best || score > best.score + 1e-9) best = { score, e };
          }
        }
        if (!best) {
          // ouverture trop courte : on raccourcit la journée
          const s = debutMin, f = Math.min(finMax, s + eff);
          if (f - s >= 60) best = { e: { type: 'T', debut: D.toHHMM(s), fin: D.toHHMM(f), pauseDebut: '', pauseFin: '' } };
        }
        if (!best) { journal.push({ niveau: 'alerte', collabId: c.id, message: `${c.nom} : aucun horaire possible le ${D.JOURS[i].toLowerCase()} (repos quotidien / ouverture).` }); return; }
        best.e.poste = poste;
        inf.sem[i] = best.e;
        B.ajouterCouverture(besoinPoste, b.creneaux, best.e, -1);
      });
    }

    infos.forEach(inf => { plan[inf.c.id] = inf.sem; });

    // besoin non couvert, une ligne par jour
    dates.forEach((d, i) => {
      if (!besoins[i].ouvert) return;
      const parts = [];
      Object.entries(restant[i]).forEach(([poste, arr]) => {
        const manque = arr.reduce((s, x) => s + Math.max(0, x), 0) * B.PAS;
        if (manque >= 60) parts.push(`${poste} ${D.fmtH(manque)}`);
      });
      if (parts.length) journal.push({ niveau: 'info', regle: 'Besoin non couvert', message: `${D.JOURS[i]} ${D.fmtDate(d)} : ${parts.join(', ')}.` });
    });
    return { plan, journal };
  }

  function candidatsCoupure(s, f, coupure, eff) {
    const res = [];
    for (let pd = RG.coupureDebutAuPlusTot; pd <= RG.coupureDebutAuPlusTard; pd += 30) {
      if (pd - s >= RG.sequenceMinSiCoupureCourte && f - (pd + coupure) >= RG.sequenceMinSiCoupureCourte) res.push(pd);
    }
    void eff;
    return res;
  }

  function scorePlacement(besoin, creneaux, e) {
    const cov = creneaux.map(() => 0);
    B.ajouterCouverture(cov, creneaux, e, 1);
    let s = 0;
    cov.forEach((x, i) => {
      if (x <= 0) return;
      const r = besoin[i];
      // gain plein tant que le besoin n'est pas couvert, faible ensuite (sur-effectif)
      s += x * (r > 0 ? Math.min(r, 1) + Math.max(0, r - 1) * 0.1 : -0.3);
    });
    return s;
  }

  /** Respect des 6 jours consécutifs maximum avec la fin de semaine précédente. */
  function corrigerJoursConsecutifs(state, lundiPrec, inf, candidats) {
    const prec = R.semaineDe(state, lundiPrec, inf.c.id);
    let fin = 0;
    for (let i = 6; i >= 0 && R.estTravaille(prec[i]); i--) fin++;
    const travaille = i => inf.jours.includes(i) || R.estTravaille(inf.sem[i]);
    let debut = 0;
    while (debut < 7 && travaille(debut)) debut++;
    if (fin + debut <= RG.joursConsecutifsMax) return;
    // retirer un jour dans la série de début, et en reprendre un plus tard
    const retirable = inf.jours.filter(i => i < debut && i !== 6);
    const aRetirer = retirable[retirable.length - 1];
    if (aRetirer == null) return;
    inf.jours = inf.jours.filter(i => i !== aRetirer);
    const rempl = candidats.find(i => !inf.jours.includes(i) && i > debut && i !== aRetirer);
    if (rempl != null) inf.jours.push(rempl);
  }

  /** Le collaborateur doit-il avoir ce week-end libre pour tenir 2 week-ends par trimestre ? */
  function weekendLibreImpose(state, c, dates, year) {
    if (c.type === 'fin_semaine') return false;
    const dim = dates[6];
    if (!dim.startsWith(String(year))) return false;
    const t = D.quarter(dim) - 1;
    const cpt = R.compteursAnnuels(state, c, year, D.addDays(dates[0], -7));
    const tousDim = R.dimanchesDeLAnnee(year).filter(d => D.quarter(d) - 1 === t);
    const nonSaisisPasses = tousDim.filter(d => d < dim && !(state.plannings[D.monday(d)] || {})[c.id]).length;
    const restantsInclus = tousDim.filter(d => d >= dim).length;
    const manque = RG.weekendsNonTravaillesParTrimestre[0] - cpt.weekendsParTrimestre[t] - nonSaisisPasses;
    return manque > 0 && restantsInclus <= manque;
  }

  /** Le collaborateur peut-il travailler ce dimanche (1 libre par mois, 12 libres par an) ? */
  function dimanchePossible(state, c, dates, year) {
    if (c.type === 'fin_semaine') return true;
    const dim = dates[6];
    const cpt = R.compteursAnnuels(state, c, year, D.addDays(dates[0], -7));
    const mois = dim.slice(0, 7);
    const dmois = R.dimanchesDuMois(mois);
    const passes = dmois.filter(d => d < dim);
    const travaillesMois = passes.filter(d => R.estTravaille(R.semaineDe(state, D.monday(d), c.id)[6])).length;
    const futurs = dmois.filter(d => d > dim).length;
    if (futurs === 0 && travaillesMois >= dmois.length - 1) return false;
    const tous = R.dimanchesDeLAnnee(year);
    const restantsApres = tous.filter(d => d > dim).length;
    const nonSaisis = tous.filter(d => d < dim && !(state.plannings[D.monday(d)] || {})[c.id]).length;
    if (cpt.dimanchesNonTravailles + nonSaisis + restantsApres < RG.dimanchesNonTravaillesMinAn) return false;
    return true;
  }

  const api = { generer, weekendLibreImpose, dimanchePossible };
  root.PL = Object.assign(root.PL || {}, { generateur: api });
  if (isNode) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
