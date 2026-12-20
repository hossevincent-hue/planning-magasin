/*
 * Génération automatique d'une semaine de planning (et de plusieurs semaines d'avance).
 * Heuristique gloutonne qui respecte les règles de l'accord (contrôlées ensuite par validerSemaine) :
 *  1. Objectif d'heures par collaborateur (contrat modulé selon la charge de la semaine et le compteur annuel)
 *  2. Choix des dimanches (volontaires, roulement équitable, 1 dimanche libre par mois, 12 par an)
 *  3. Choix des jours travaillés (5 jours, repos dans la semaine d'un dimanche travaillé, 6 jours consécutifs max,
 *     week-ends libres par trimestre, souhaits de repos)
 *  4. Placement des horaires là où le besoin restant est le plus fort (coupure entre 11h et 14h,
 *     amplitude, repos quotidien de 11h), puis découpage de la journée en activités selon les compétences.
 */
(function (root) {
  'use strict';
  const isNode = typeof module !== 'undefined' && module.exports;
  const D = isNode ? require('./dates.js') : root.PL.dates;
  const R = isNode ? require('./rules.js') : root.PL.regles;
  const B = isNode ? require('./besoins.js') : root.PL.besoins;
  const RG = R.REGLES;

  const TYPES_ABSENCE_PLANNING = { CP: 1, MAL: 1, RS: 1, ABS: 1, S0: 1, F: 1 };
  const SEGMENT_MIN = 90; // durée minimale d'une activité dans la journée

  const arr15 = m => Math.round(m / 15) * 15;

  function absencesDuJour(state, collabId, dateIso) {
    return (state.absences || []).filter(a => a.collabId === collabId && a.debut <= dateIso && (a.fin || a.debut) >= dateIso);
  }

  /** Activités que le collaborateur peut tenir et pour lesquelles un besoin est calculé. */
  function competences(state, c) {
    const avecBesoin = new Set(B.activitesAvecBesoin(state).map(a => a.code));
    const principale = R.activitePrincipale(c);
    const liste = [principale].concat((c.competences || []).filter(x => x !== principale));
    const res = liste.filter(x => avecBesoin.has(x));
    return res.length ? res : [principale];
  }

  function besoinHebdoMoyen(state, code) {
    const parSemaine = {};
    Object.keys(state.besoins || {}).forEach(d => {
      const l = D.monday(d);
      parSemaine[l] = (parSemaine[l] || 0) + (B.heuresNecessaires(state, d)[code] || 0);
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
    const restant = besoins.map(b => { const o = {}; Object.entries(b.postes).forEach(([p, a]) => { o[p] = a.slice(); }); return o; });
    const ancien = state.plannings[lundi] || {};
    const lundiPrec = D.addDays(lundi, -7);
    const collabs = (state.collaborateurs || []).filter(c => c.actif !== false);
    const plan = {};

    // ---------- 1. Préparation ----------
    const infos = collabs.map(c => {
      const sem = [null, null, null, null, null, null, null];
      const dispo = [true, true, true, true, true, true, true];
      const souhaitRepos = [false, false, false, false, false, false, false];
      const preference = [null, null, null, null, null, null, null];
      (c.joursReposSouhaites || []).forEach(j => { souhaitRepos[j] = true; });
      dates.forEach((d, i) => {
        const old = ancien[c.id] && ancien[c.id][i];
        if (options.conserverVerrouilles !== false && old && old.verrou) { sem[i] = JSON.parse(JSON.stringify(old)); dispo[i] = false; return; }
        if (!besoins[i].ouvert) dispo[i] = false;
        absencesDuJour(state, c.id, d).forEach(a => {
          if (TYPES_ABSENCE_PLANNING[a.type]) {
            if (a.type === 'F') {
              const segs = a.heureDebut ? [{ debut: a.heureDebut, fin: a.heureFin || '17:00', act: 'FOR' }] : [{ debut: '09:00', fin: '12:00', act: 'FOR' }, { debut: '13:00', fin: '17:00', act: 'FOR' }];
              sem[i] = R.completer({ type: 'T', segments: segs, note: a.note || 'Formation' });
            } else sem[i] = { type: a.type, note: a.note || '', accordCollab: !!a.accordCollab };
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
      const joursForces = sem.filter(e => R.estTravaille(e)).length;
      return { c, act: R.activitePrincipale(c), comp: competences(state, c), sem, dispo, souhaitRepos, preference, semaineAZero, absJours, joursForces };
    });

    // Indice de charge de la semaine par activité
    const indices = {};
    B.activitesAvecBesoin(state).forEach(a => {
      const moy = besoinHebdoMoyen(state, a.code);
      const brut = dates.reduce((s, d) => s + (B.heuresNecessaires(state, d)[a.code] || 0), 0);
      indices[a.code] = moy > 0 && brut > 0 ? brut / moy : 1;
    });

    infos.forEach(inf => {
      const c = inf.c;
      const contrat = c.contratH * 60;
      if (inf.semaineAZero) { inf.objectif = 0; inf.nbJours = 0; return; }
      let obj;
      const idx = Math.max(0.5, Math.min(1.5, indices[inf.act] || 1));
      const cpt = R.compteursAnnuels(state, c, year, lundiPrec);
      if (c.type === 'partiel_annualise') {
        obj = contrat * Math.max(1 - RG.variationTempsPartielAnnualise, Math.min(1 + RG.variationTempsPartielAnnualise, idx));
      } else if (c.type === 'module') {
        obj = contrat * idx;
        if (cpt.semainesPlanifiees > 0) {
          const ecart = contrat * cpt.semainesPlanifiees - cpt.absences - cpt.effectif;
          obj += Math.max(-180, Math.min(180, ecart / Math.max(4, 52 - D.isoWeek(lundi))));
        }
        obj = Math.max(RG.presenceMinParJours[5], Math.min(RG.semaineHauteMax, obj));
      } else obj = contrat;
      obj = arr15(obj * Math.max(0, (5 - inf.absJours) / 5));
      const fixe = inf.sem.reduce((s, e) => s + R.effectif(e), 0);
      inf.objectif = Math.max(0, obj - fixe);
      const maxJours = Math.max(0, RG.joursTravaillesSemaine - inf.absJours - inf.joursForces);
      const dayMin = c.type === 'partiel_annualise' ? RG.dureeJourMinAnnualise : RG.dureeJourMin;
      let n = maxJours;
      if (c.type !== 'module') {
        while (n > 1 && (inf.objectif / n < Math.max(dayMin, 5 * 60) || (RG.presenceMinParJours[n] && inf.objectif < RG.presenceMinParJours[n] && inf.absJours === 0))) n--;
      }
      if (inf.objectif <= 0) n = 0;
      inf.nbJours = Math.min(n, inf.dispo.filter(Boolean).length);
    });

    // ---------- 2. Dimanche ----------
    const iDim = 6;
    const dimancheChoisi = new Set();
    infos.forEach(inf => { inf.weekendLibreImpose = weekendLibreImpose(state, inf.c, dates, year); });
    if (besoins[iDim].ouvert) {
      const besoinDim = Object.values(besoins[iDim].totalMinutes).reduce((a, b) => a + b, 0);
      const candidats = infos.filter(inf => inf.dispo[iDim] && inf.nbJours > 0 && (inf.c.volontaireDimanche || inf.c.type === 'fin_semaine') && dimanchePossible(state, inf.c, dates, year) && !inf.weekendLibreImpose && !inf.souhaitRepos[iDim]);
      const cpts = new Map(candidats.map(inf => [inf.c.id, R.compteursAnnuels(state, inf.c, year, lundiPrec).dimanchesTravailles]));
      candidats.sort((a, b) => (a.c.type === 'fin_semaine' ? -1 : 0) - (b.c.type === 'fin_semaine' ? -1 : 0) || cpts.get(a.c.id) - cpts.get(b.c.id));
      const ouvertMin = besoins[iDim].fin - besoins[iDim].debut;
      let couvert = 0;
      const parAct = {};
      for (const inf of candidats) {
        const besoinAct = besoins[iDim].totalMinutes[inf.act] || 0;
        if (inf.c.type !== 'fin_semaine' && (parAct[inf.act] || 0) >= besoinAct) continue;
        if (couvert >= besoinDim && inf.c.type !== 'fin_semaine') break;
        dimancheChoisi.add(inf.c.id);
        const h = Math.min(ouvertMin, inf.c.souhaitDimanche === 'demi' ? 5 * 60 : RG.effectifJourMax);
        couvert += h; parAct[inf.act] = (parAct[inf.act] || 0) + h;
      }
      if (couvert < besoinDim) journal.push({ niveau: 'alerte', regle: 'Volontaires dimanche', message: `Dimanche ${D.fmtDate(dates[iDim])} : pas assez de volontaires pour couvrir le besoin (${D.fmtH(couvert)} / ${D.fmtH(besoinDim)}).` });
    }

    // ---------- 3. Choix des jours ----------
    const chargeJour = dates.map((d, i) => Object.assign({}, besoins[i].totalMinutes));
    const ordre = infos.slice().sort((a, b) => a.dispo.filter(Boolean).length - b.dispo.filter(Boolean).length);
    ordre.forEach(inf => {
      const c = inf.c;
      inf.jours = [];
      if (inf.nbJours <= 0) return;
      const travailleDim = dimancheChoisi.has(c.id);
      const candidats = [];
      for (let i = 0; i < 6; i++) if (inf.dispo[i]) candidats.push(i);
      if (c.type === 'fin_semaine') {
        if (travailleDim) inf.jours.push(6);
        [5, 4].forEach(i => { if (inf.dispo[i] && inf.jours.length < inf.nbJours) inf.jours.push(i); });
      } else {
        let n = inf.nbJours;
        // dimanche travaillé => 2 jours de repos du lundi au samedi de la même semaine
        if (travailleDim) { inf.jours.push(6); n = Math.min(n - 1, 4 - inf.joursForces); }
        const charge = i => inf.comp.reduce((s, a) => s + (chargeJour[i][a] || 0), 0);
        const score = i => charge(i) - (inf.souhaitRepos[i] ? 100000 : 0);
        const tri = candidats.slice().sort((a, b) => score(b) - score(a));
        for (const i of tri) { if (n <= 0) break; if (inf.weekendLibreImpose && i === 5) continue; inf.jours.push(i); n--; }
        corrigerJoursConsecutifs(state, lundiPrec, inf, candidats);
      }
      inf.jours.sort((a, b) => a - b);
      const parJour = inf.jours.length ? inf.objectif / inf.jours.length : 0;
      inf.jours.forEach(i => { chargeJour[i][inf.act] = (chargeJour[i][inf.act] || 0) - parJour; });
      if (inf.jours.length < inf.nbJours) journal.push({ niveau: 'info', regle: 'Génération', collabId: c.id, message: `${c.nom} : seulement ${inf.jours.length} jour(s) planifiable(s) sur ${inf.nbJours}.` });
    });

    // ---------- 4. Durées journalières ----------
    infos.forEach(inf => {
      const c = inf.c;
      inf.durees = {};
      if (!inf.jours.length) return;
      const dayMin = c.type === 'partiel_annualise' ? RG.dureeJourMinAnnualise : RG.dureeJourMin;
      const poids = inf.jours.map(i => Math.max(1, inf.comp.reduce((s, a) => s + (besoins[i].totalMinutes[a] || 0), 0)));
      const sp = poids.reduce((a, b) => a + b, 0);
      const maxJ = i => {
        const b = besoins[i];
        let m = RG.effectifJourMax;
        if (i === 6 && c.souhaitDimanche === 'demi') m = Math.min(m, 5 * 60);
        return Math.min(m, b.finJournee - b.debutJournee);
      };
      const minJ = i => Math.min(dayMin, maxJ(i));
      const durees = inf.jours.map((i, k) => arr15(Math.max(minJ(i), Math.min(maxJ(i), inf.objectif / inf.jours.length * 0.5 + inf.objectif * poids[k] / sp * 0.5))));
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

    // ---------- 5. Placement des horaires et des activités, jour par jour ----------
    for (let i = 0; i < 7; i++) {
      const b = besoins[i];
      if (!b.ouvert) continue;
      infos.forEach(inf => R.segmentsDe(inf.sem[i], inf.c).forEach(sg => { if (restant[i][sg.act]) B.ajouterSegment(restant[i][sg.act], b.creneaux, sg, -1); }));
      const aPlacer = infos.filter(inf => inf.durees && inf.durees[i]).sort((a, z) => z.durees[i] - a.durees[i]);
      aPlacer.forEach(inf => {
        const c = inf.c;
        const eff = inf.durees[i];
        const vide = b.creneaux.map(() => 0);
        // besoin utile pour ce collaborateur : le plus fort de ses activités sur chaque créneau
        const utile = b.creneaux.map((m, k) => Math.max(...inf.comp.map(a => (restant[i][a] || vide)[k])));
        const coupure = eff > 6 * 60 ? (state.parametres.pauseRepas || 60) : 0;
        const amp = eff + coupure;
        const bornes = inf.comp.map(a => { const act = B.activite(state, a); return act.source === 'fixe' && act.debut && act.fin ? [D.toMin(act.debut), D.toMin(act.fin)] : [b.debut, b.fin]; });
        const lo = Math.min(...bornes.map(x => x[0]));
        const hi = Math.max(b.fin, ...bornes.map(x => x[1]));
        const veille = i === 0 ? R.semaineDe(state, lundiPrec, c.id)[6] : inf.sem[i - 1];
        let debutMin = lo;
        if (R.estTravaille(veille) && veille.fin) debutMin = Math.max(debutMin, D.toMin(veille.fin) + RG.reposQuotidienMin - 24 * 60);
        if (c.heureDebutMin) debutMin = Math.max(debutMin, D.toMin(c.heureDebutMin));
        let finMax = Math.min(hi, b.finJournee);
        if (c.heureFinMax) finMax = Math.min(finMax, D.toMin(c.heureFinMax));
        let best = null;
        for (let s = debutMin; s + amp <= finMax; s += 15) {
          if (s <= RG.heureDebutTot && amp > RG.amplitudeMaxDebutTot) continue;
          const cands = coupure ? candidatsCoupure(s, s + amp, coupure) : [null];
          for (const pd of cands) {
            const blocs = pd == null ? [[s, s + amp]] : [[s, pd], [pd + coupure, s + amp]];
            let score = scoreBlocs(utile, b.creneaux, blocs);
            if (inf.preference[i] === 'matin') score -= (s - lo) / 60;
            if (inf.preference[i] === 'apres-midi') score -= (finMax - (s + amp)) / 60;
            if (!best || score > best.score + 1e-9) best = { score, blocs };
          }
        }
        if (!best && finMax - debutMin >= 60) best = { blocs: [[debutMin, Math.min(finMax, debutMin + eff)]] };
        if (!best) { journal.push({ niveau: 'alerte', regle: 'Génération', collabId: c.id, message: `${c.nom} : aucun horaire possible le ${D.JOURS[i].toLowerCase()} (repos quotidien / ouverture).` }); return; }
        const segments = decouperActivites(best.blocs, inf, restant[i], b.creneaux);
        segments.forEach(sg => { if (restant[i][sg.act]) B.ajouterSegment(restant[i][sg.act], b.creneaux, sg, -1); });
        inf.sem[i] = R.completer({ type: 'T', segments });
      });
    }

    infos.forEach(inf => { plan[inf.c.id] = inf.sem; });

    dates.forEach((d, i) => {
      if (!besoins[i].ouvert) return;
      const parts = [];
      Object.entries(restant[i]).forEach(([code, arr]) => {
        const manque = arr.reduce((s, x) => s + Math.max(0, x), 0) * B.PAS;
        if (manque >= 60) parts.push(`${code} ${D.fmtH(manque)}`);
      });
      if (parts.length) journal.push({ niveau: 'info', regle: 'Besoin non couvert', jour: i, message: `${parts.join(', ')}.` });
    });
    return { plan, journal };
  }

  /**
   * Découpe les blocs de travail en activités : chaque quart d'heure va à l'activité (parmi les compétences)
   * qui manque le plus de monde, avec une préférence pour l'activité principale ; les séquences de
   * moins d'une heure sont absorbées par la séquence voisine.
   */
  function decouperActivites(blocs, inf, restant, creneaux) {
    const segments = [];
    blocs.forEach(([deb, fin]) => {
      const pas = [];
      for (let m = deb; m < fin; m += 15) {
        const k = creneaux.findIndex(x => x <= m && m < x + B.PAS);
        let meilleur = inf.act, val = -Infinity;
        inf.comp.forEach(a => {
          const r = (restant[a] && k >= 0 ? restant[a][k] : 0) + (a === inf.act ? 0.35 : 0) + (a === pas[pas.length - 1] ? 0.5 : 0);
          if (r > val) { val = r; meilleur = a; }
        });
        pas.push(meilleur);
      }
      let runs = [];
      pas.forEach((a, j) => { const m = deb + j * 15; const der = runs[runs.length - 1]; if (der && der.act === a) der.fin = m + 15; else runs.push({ debut: m, fin: m + 15, act: a }); });
      for (let guard = 0; guard < 50 && runs.length > 1; guard++) {
        const k = runs.findIndex(r => r.fin - r.debut < SEGMENT_MIN);
        if (k < 0) break;
        const v = k === 0 ? 1 : (k === runs.length - 1 ? k - 1 : ((runs[k - 1].fin - runs[k - 1].debut) >= (runs[k + 1].fin - runs[k + 1].debut) ? k - 1 : k + 1));
        runs[v].debut = Math.min(runs[v].debut, runs[k].debut);
        runs[v].fin = Math.max(runs[v].fin, runs[k].fin);
        runs.splice(k, 1);
        const fus = [];
        runs.forEach(r => { const der = fus[fus.length - 1]; if (der && der.act === r.act) der.fin = r.fin; else fus.push(r); });
        runs = fus;
      }
      runs.forEach(r => segments.push({ debut: D.toHHMM(r.debut), fin: D.toHHMM(r.fin), act: r.act }));
    });
    return segments;
  }

  function candidatsCoupure(s, f, coupure) {
    const res = [];
    for (let pd = RG.coupureDebutAuPlusTot; pd <= RG.coupureDebutAuPlusTard; pd += 30) {
      if (pd - s >= RG.sequenceMinSiCoupureCourte && f - (pd + coupure) >= RG.sequenceMinSiCoupureCourte) res.push(pd);
    }
    return res;
  }

  function scoreBlocs(besoin, creneaux, blocs) {
    const cov = creneaux.map(() => 0);
    blocs.forEach(([a, z]) => B.ajouterSegment(cov, creneaux, { debut: D.toHHMM(a), fin: D.toHHMM(z) }, 1));
    let s = 0;
    cov.forEach((x, i) => {
      if (x <= 0) return;
      const r = besoin[i];
      s += x * (r > 0 ? Math.min(r, 1) + Math.max(0, r - 1) * 0.1 : -0.3);
    });
    return s;
  }

  function corrigerJoursConsecutifs(state, lundiPrec, inf, candidats) {
    const prec = R.semaineDe(state, lundiPrec, inf.c.id);
    let fin = 0;
    for (let i = 6; i >= 0 && R.estTravaille(prec[i]); i--) fin++;
    const travaille = i => inf.jours.includes(i) || R.estTravaille(inf.sem[i]);
    let debut = 0;
    while (debut < 7 && travaille(debut)) debut++;
    if (fin + debut <= RG.joursConsecutifsMax) return;
    const retirable = inf.jours.filter(i => i < debut && i !== 6);
    const aRetirer = retirable[retirable.length - 1];
    if (aRetirer == null) return;
    inf.jours = inf.jours.filter(i => i !== aRetirer);
    const rempl = candidats.find(i => !inf.jours.includes(i) && i > debut && i !== aRetirer);
    if (rempl != null) inf.jours.push(rempl);
  }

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

  function dimanchePossible(state, c, dates, year) {
    if (c.type === 'fin_semaine') return true;
    const dim = dates[6];
    const cpt = R.compteursAnnuels(state, c, year, D.addDays(dates[0], -7));
    const dmois = R.dimanchesDuMois(dim.slice(0, 7));
    const travaillesMois = dmois.filter(d => d < dim).filter(d => R.estTravaille(R.semaineDe(state, D.monday(d), c.id)[6])).length;
    const futurs = dmois.filter(d => d > dim).length;
    if (futurs === 0 && travaillesMois >= dmois.length - 1) return false;
    const tous = R.dimanchesDeLAnnee(year);
    const restantsApres = tous.filter(d => d > dim).length;
    const nonSaisis = tous.filter(d => d < dim && !(state.plannings[D.monday(d)] || {})[c.id]).length;
    if (cpt.dimanchesNonTravailles + nonSaisis + restantsApres < RG.dimanchesNonTravaillesMinAn) return false;
    return true;
  }

  /** Génère plusieurs semaines à la suite (par défaut, seulement celles qui n'ont pas encore de planning). */
  function genererPlusieurs(state, lundiDepart, nbSemaines, options) {
    options = options || {};
    const faits = [], journal = [];
    for (let w = 0; w < nbSemaines; w++) {
      const l = D.addDays(lundiDepart, w * 7);
      if (state.plannings[l] && !options.ecraser) continue;
      const r = generer(state, l, options);
      state.plannings[l] = r.plan;
      faits.push(l);
      r.journal.forEach(j => journal.push(Object.assign({ lundi: l }, j)));
    }
    return { faits, journal };
  }

  /** Dernière semaine planifiée sans trou à partir de la semaine donnée (null si elle est vide). */
  function horizon(state, lundiCourant) {
    let l = lundiCourant, dernier = null;
    for (let w = 0; w < 104 && state.plannings[l]; w++) { dernier = l; l = D.addDays(l, 7); }
    return dernier;
  }

  const api = { generer, genererPlusieurs, horizon, weekendLibreImpose, dimanchePossible, decouperActivites, competences };
  root.PL = Object.assign(root.PL || {}, { generateur: api });
  if (isNode) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
