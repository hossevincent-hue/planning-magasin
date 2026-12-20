/*
 * Règles sociales : accord temps de travail magasin (suivi en heures, au 1er janvier 2024)
 * et règles du travail du dimanche. Toutes les valeurs sont regroupées dans REGLES
 * pour pouvoir être ajustées sans toucher au moteur.
 */
(function (root) {
  'use strict';
  const D = (typeof module !== 'undefined' && module.exports) ? require('./dates.js') : root.PL.dates;

  const REGLES = {
    dureeAnnuelleTempsPlein: 1607 * 60,       // 1607 h hors CP pour un temps plein présent toute l'année
    contratTempsPlein: 35 * 60,
    amplitudeMax: 12 * 60,                    // interruption comprise
    amplitudeMaxDerogatoire: 13 * 60,
    amplitudeMaxDebutTot: 8 * 60,             // MER / HSC qui débutent avant 7h00 (inclus)
    heureDebutTot: 7 * 60,
    joursTravaillesSemaine: 5,
    semainesSixJoursMaxAn: 6,
    joursConsecutifsMax: 6,
    reposQuotidienMin: 11 * 60,
    reposQuotidienDerogatoire: 9 * 60,
    horairesDerogatoiresMaxAn: 2,
    effectifJourMax: 10 * 60,
    effectifJourMaxDerogatoire: 12 * 60,
    dureeJourMin: 3 * 60,
    dureeJourMinAnnualise: 5 * 60,
    sequenceMinSiCoupureCourte: 2 * 60,       // si coupure <= 1 h, une séquence peut faire 2 h
    coupureMin: 30, coupureMax: 60, coupureMaxSurDemande: 120,
    coupureDebutAuPlusTot: 11 * 60, coupureDebutAuPlusTard: 14 * 60,
    pauseCourte: 10, pauseLongue: 20, seuilPauseLongue: 6 * 60,
    reposDemiJourneeMaxAn: 6,
    semaineBasseSous: 35 * 60,
    semaineHauteMax: 42 * 60,
    semaineHauteExceptionnelle: 44 * 60,      // 8 fois par an, 2 semaines consécutives max
    semainesHautes44MaxAn: 8,
    semainesHautes44Consecutives: 2,
    semaineAbsolueMax: 48 * 60,
    presenceMinParJours: { 5: 29 * 60, 4: 24 * 60, 3: 18 * 60, 2: 12 * 60, 1: 5 * 60 },
    variationTempsPartielAnnualise: 0.10,     // +/- 10 % de l'horaire contrat
    contratMinTempsPartiel: 27 * 60,
    semaineAZeroLimite: '10-31',              // après le 31 octobre : accord du collaborateur
    weekendsNonTravaillesMinAn: 12,
    weekendsNonTravaillesParTrimestre: [2, 4],
    dimanchesNonTravaillesMinAn: 12,
    dimancheNonTravailleParMois: 1,
    majorationDimanche: 1.5,
    majorationFerie: 2.0,
    nuitDebut: 21 * 60, nuitFin: 6 * 60,
    reposSupplementairesDimanche: [ { max: 15, jours: 0.5 }, { max: 25, jours: 1 }, { max: Infinity, jours: 1.5 } ],
    deplacementMax: 7 * 60
  };

  const TYPES = {
    T: { label: 'Travail', travail: true, couleur: '#2563eb' },
    F: { label: 'Formation', travail: true, couleur: '#7c3aed' },
    CP: { label: 'Congé payé', absence: true, couleur: '#16a34a' },
    RS: { label: 'Repos sup. dimanche', absence: true, couleur: '#0d9488' },
    FER: { label: 'Férié chômé', absence: true, couleur: '#64748b' },
    MAL: { label: 'Maladie', absence: true, couleur: '#dc2626' },
    ABS: { label: 'Autre absence', absence: true, couleur: '#9ca3af' },
    S0: { label: 'Semaine à 0', absence: true, couleur: '#a3a3a3' }
  };

  const TYPES_CONTRAT = {
    module: 'Temps plein modulé',
    partiel_annualise: 'Temps partiel annualisé',
    partiel: 'Temps partiel fixe',
    fin_semaine: 'Contrat fin de semaine'
  };

  function estTravaille(e) { return !!(e && TYPES[e.type] && TYPES[e.type].travail); }
  function estAbsence(e) { return !!(e && TYPES[e.type] && TYPES[e.type].absence); }

  const CODES_ANCIENS_POSTES = { Vente: 'VEN', Caisse: 'CAI', Logistique: 'LOG' };
  /** Code d'activité principale d'un collaborateur (compatibilité avec l'ancien champ "poste"). */
  function activitePrincipale(c) { return (c && (c.activite || CODES_ANCIENS_POSTES[c.poste] || c.poste)) || 'VEN'; }

  /**
   * Segments d'activité d'une journée travaillée : [{debut, fin, act}], triés.
   * Une journée peut enchaîner plusieurs activités ; un trou entre deux segments est une coupure.
   */
  function segmentsDe(e, c) {
    if (!estTravaille(e)) return [];
    if (e.segments && e.segments.length) return e.segments.slice().sort((a, b) => D.toMin(a.debut) - D.toMin(b.debut));
    if (!e.debut || !e.fin) return [];
    const act = e.act || (e.type === 'F' ? 'FOR' : (CODES_ANCIENS_POSTES[e.poste] || e.poste || activitePrincipale(c)));
    if (e.pauseDebut && e.pauseFin) return [{ debut: e.debut, fin: e.pauseDebut, act }, { debut: e.pauseFin, fin: e.fin, act }];
    return [{ debut: e.debut, fin: e.fin, act }];
  }

  /** Recalcule début, fin et coupure d'une entrée à partir de ses segments (fusionne les segments contigus de même activité). */
  function completer(e) {
    if (!e || !e.segments) return e;
    const segs = e.segments.filter(sg => sg.debut && sg.fin && D.toMin(sg.fin) > D.toMin(sg.debut))
      .sort((a, b) => D.toMin(a.debut) - D.toMin(b.debut));
    const fus = [];
    segs.forEach(sg => {
      const der = fus[fus.length - 1];
      if (der && der.act === sg.act && D.toMin(der.fin) >= D.toMin(sg.debut)) der.fin = D.toHHMM(Math.max(D.toMin(der.fin), D.toMin(sg.fin)));
      else fus.push({ debut: sg.debut, fin: sg.fin, act: sg.act });
    });
    e.segments = fus;
    if (!fus.length) { e.debut = e.fin = e.pauseDebut = e.pauseFin = ''; e.nbCoupures = 0; return e; }
    e.debut = fus[0].debut; e.fin = fus[fus.length - 1].fin;
    const trous = [];
    for (let i = 1; i < fus.length; i++) if (D.toMin(fus[i].debut) > D.toMin(fus[i - 1].fin)) trous.push([fus[i - 1].fin, fus[i].debut]);
    e.nbCoupures = trous.length;
    e.pauseDebut = trous.length ? trous[0][0] : ''; e.pauseFin = trous.length ? trous[0][1] : '';
    return e;
  }

  /** Durée de la coupure (dépointée) en minutes. */
  function dureeCoupure(e) {
    if (!e || e.pauseDebut == null || e.pauseDebut === '' || e.pauseFin == null || e.pauseFin === '') return 0;
    return Math.max(0, D.toMin(e.pauseFin) - D.toMin(e.pauseDebut));
  }
  /** Temps de travail effectif d'une journée (les pauses de 10/20 min sont rémunérées et non dépointées). */
  function effectif(e) {
    if (!estTravaille(e)) return 0;
    if (e.segments && e.segments.length) return e.segments.reduce((t, sg) => t + Math.max(0, D.toMin(sg.fin) - D.toMin(sg.debut)), 0);
    if (!e.debut || !e.fin) return 0;
    return Math.max(0, D.toMin(e.fin) - D.toMin(e.debut) - dureeCoupure(e));
  }
  function amplitude(e) { return estTravaille(e) && e.debut && e.fin ? D.toMin(e.fin) - D.toMin(e.debut) : 0; }

  /** Heures "assimilées" d'une absence (base contrat / 5 jours). */
  function heuresAbsence(e, collab) {
    if (!estAbsence(e)) return 0;
    if (e.type === 'S0') return 0;
    return Math.round(collab.contratH * 60 / 5);
  }

  /** Temps de pause rémunérée de référence pour une séquence. */
  function pauseRemuneree(e) {
    if (!estTravaille(e)) return 0;
    const c = dureeCoupure(e), deb = D.toMin(e.debut), fin = D.toMin(e.fin);
    const seqs = c > 0 ? [D.toMin(e.pauseDebut) - deb, fin - D.toMin(e.pauseFin)] : [fin - deb];
    return seqs.reduce((s, x) => s + (x >= REGLES.seuilPauseLongue ? REGLES.pauseLongue : x > 0 ? REGLES.pauseCourte : 0), 0);
  }

  function reposSupDimanche(nbDimanches) {
    if (nbDimanches <= 0) return 0;
    for (const t of REGLES.reposSupplementairesDimanche) if (nbDimanches <= t.max) return t.jours;
    return 0;
  }

  function semaineDe(state, lundi, collabId) {
    const p = state.plannings[lundi];
    return (p && p[collabId]) || [null, null, null, null, null, null, null];
  }

  function estFerie(state, dateIso) {
    const y = Number(dateIso.slice(0, 4));
    return !!D.joursFeries(y)[dateIso];
  }

  /** Liste des lundis (avec planning) d'une année civile, triés. */
  function lundisPlanifies(state, year) {
    return Object.keys(state.plannings).filter(l => {
      const dates = D.weekDates(l);
      return dates.some(d => d.startsWith(String(year)));
    }).sort();
  }

  /** Synthèse d'une semaine pour un collaborateur. */
  function syntheseSemaine(state, lundi, collab) {
    const sem = semaineDe(state, lundi, collab.id);
    let eff = 0, abs = 0, jours = 0, absJours = 0;
    sem.forEach(e => { eff += effectif(e); if (estTravaille(e)) jours++; if (estAbsence(e)) { abs += heuresAbsence(e, collab); if (e.type !== 'S0') absJours++; } });
    return { effectif: eff, absences: abs, total: eff + abs, jours, absJours, semaineAZero: sem.some(e => e && e.type === 'S0') };
  }

  /** Compteurs annuels d'un collaborateur. */
  function compteursAnnuels(state, collab, year, jusquA) {
    const res = {
      effectif: 0, absences: 0, dimanchesTravailles: 0, dimanchesNonTravailles: 0, feriesTravailles: 0,
      weekendsNonTravailles: 0, weekendsParTrimestre: [0, 0, 0, 0], semainesParTrimestre: [0, 0, 0, 0], semaines6j: 0, semaines44: 0,
      semainesBasses: 0, semainesPlanifiees: 0, heuresDimanche: 0, heuresFerie: 0, heuresNuit: 0,
      derogatoires: 0, dimanchesParMois: {}, semainesAZero: 0
    };
    lundisPlanifies(state, year).forEach(lundi => {
      if (jusquA && lundi > jusquA) return;
      const p = state.plannings[lundi];
      if (!p || !p[collab.id]) return;
      const sem = p[collab.id];
      const dates = D.weekDates(lundi);
      res.semainesPlanifiees++;
      if (dates[6].startsWith(String(year))) res.semainesParTrimestre[D.quarter(dates[6]) - 1]++;
      let effSem = 0, jours = 0;
      sem.forEach((e, i) => {
        if (!dates[i].startsWith(String(year))) return;
        const eff = effectif(e);
        res.effectif += eff; effSem += eff;
        if (estTravaille(e)) jours++;
        res.absences += heuresAbsence(e, collab);
        if (e && e.derogatoire) res.derogatoires++;
        if (estTravaille(e)) res.heuresNuit += minutesNuit(e);
        if (i === 6) {
          const mois = dates[i].slice(0, 7);
          res.dimanchesParMois[mois] = res.dimanchesParMois[mois] || { travailles: 0, total: 0 };
          res.dimanchesParMois[mois].total++;
          if (estTravaille(e)) { res.dimanchesTravailles++; res.heuresDimanche += eff; res.dimanchesParMois[mois].travailles++; }
          else res.dimanchesNonTravailles++;
        }
        if (estFerie(state, dates[i]) && estTravaille(e)) { res.feriesTravailles++; res.heuresFerie += eff; }
      });
      if (sem.some(e => e && e.type === 'S0')) res.semainesAZero++;
      if (jours >= 6) res.semaines6j++;
      if (effSem > REGLES.semaineHauteMax) res.semaines44++;
      if (effSem > 0 && effSem < REGLES.semaineBasseSous) res.semainesBasses++;
      if (!estTravaille(sem[5]) && !estTravaille(sem[6]) && dates[6].startsWith(String(year))) {
        res.weekendsNonTravailles++;
        res.weekendsParTrimestre[D.quarter(dates[6]) - 1]++;
      }
    });
    res.reposSupAcquis = collab.type === 'fin_semaine' ? 0 : reposSupDimanche(res.dimanchesTravailles);
    const prorata = (collab.contratH * 60) / REGLES.contratTempsPlein;
    res.objectifAnnuel = Math.round(REGLES.dureeAnnuelleTempsPlein * prorata);
    return res;
  }

  function minutesNuit(e) {
    const deb = D.toMin(e.debut), fin = D.toMin(e.fin);
    let m = 0;
    if (deb < REGLES.nuitFin) m += Math.min(fin, REGLES.nuitFin) - deb;
    if (fin > REGLES.nuitDebut) m += fin - Math.max(deb, REGLES.nuitDebut);
    return Math.max(0, m);
  }

  /**
   * Contrôle une semaine de planning. Retourne une liste d'alertes :
   * { niveau: 'erreur'|'alerte'|'info', collabId, jour (0-6 ou null), regle, message }
   */
  function validerSemaine(state, lundi) {
    const alertes = [];
    const dates = D.weekDates(lundi);
    const year = Number(lundi.slice(0, 4));
    const lundiPrec = D.addDays(lundi, -7);
    const add = (niveau, collabId, jour, regle, message) => alertes.push({ niveau, collabId, jour, regle, message });

    (state.collaborateurs || []).filter(c => c.actif !== false).forEach(c => {
      const p = state.plannings[lundi];
      if (!p || !p[c.id]) return;
      const sem = p[c.id];
      const prec = semaineDe(state, lundiPrec, c.id);
      const annualise = c.type === 'partiel_annualise';
      const finSemaine = c.type === 'fin_semaine';

      // --- Contrôles journaliers ---
      sem.forEach((e, i) => {
        if (!estTravaille(e)) return;
        if (!e.debut || !e.fin) { add('erreur', c.id, i, 'Horaires', 'Horaires de début / fin manquants.'); return; }
        const deb = D.toMin(e.debut), fin = D.toMin(e.fin), amp = fin - deb, eff = effectif(e), coup = dureeCoupure(e);
        if (fin <= deb) { add('erreur', c.id, i, 'Horaires', 'L\'heure de fin doit être après l\'heure de début.'); return; }

        const ampMax = e.derogatoire ? REGLES.amplitudeMaxDerogatoire : REGLES.amplitudeMax;
        if (amp > ampMax) add('erreur', c.id, i, 'Amplitude', `Amplitude de ${D.fmtH(amp)} (> ${D.fmtH(ampMax)}, coupure comprise).`);
        if (deb <= REGLES.heureDebutTot && amp > REGLES.amplitudeMaxDebutTot)
          add('alerte', c.id, i, 'Amplitude MER/HSC', `Début à ${e.debut} : pour la MER et les HSC débutant avant 7h00, l'amplitude est limitée à 8h (ici ${D.fmtH(amp)}).`);

        const effMax = e.derogatoire ? REGLES.effectifJourMaxDerogatoire : REGLES.effectifJourMax;
        if (eff > effMax) add('erreur', c.id, i, 'Durée journalière', `${D.fmtH(eff)} de travail effectif (> ${D.fmtH(effMax)}).`);

        const min = annualise ? REGLES.dureeJourMinAnnualise : REGLES.dureeJourMin;
        if (eff < min && i !== 6 && !e.demandeCollab)
          add('alerte', c.id, i, 'Durée de séquence', `Journée de ${D.fmtH(eff)} : minimum ${D.fmtH(min)}${annualise ? ' (annualisé)' : ''}, sauf demande/accord du collaborateur ou dimanche.`);

        const maxCoup = e.derogatoire ? 2 : 1;
        if ((e.nbCoupures || 0) > maxCoup) add('erreur', c.id, i, 'Coupure', `${e.nbCoupures} interruptions dans la journée : ${maxCoup === 1 ? 'une seule interruption dépointée est autorisée (2 en horaire dérogatoire)' : '2 interruptions maximum en horaire dérogatoire'}.`);
        if (coup > 0) {
          const pd = D.toMin(e.pauseDebut), pf = D.toMin(e.pauseFin);
          if (pd <= deb || pf >= fin) add('erreur', c.id, i, 'Coupure', 'La coupure doit être comprise entre le début et la fin de journée.');
          const coupMax = e.demandeCollab ? REGLES.coupureMaxSurDemande : REGLES.coupureMax;
          if (coup < REGLES.coupureMin || coup > coupMax)
            add('erreur', c.id, i, 'Coupure', `Coupure de ${coup} min : elle doit durer entre 30 min et ${coupMax === 120 ? '2h (sur demande du collaborateur)' : '1h'}.`);
          if (!e.demandeCollab && (pd < REGLES.coupureDebutAuPlusTot || pd > REGLES.coupureDebutAuPlusTard))
            add('alerte', c.id, i, 'Coupure repas', `Départ en coupure à ${e.pauseDebut} : il doit intervenir entre 11h et 14h (sauf accord du collaborateur).`);
          const s1 = pd - deb, s2 = fin - pf;
          const seqMin = coup <= 60 ? REGLES.sequenceMinSiCoupureCourte : min;
          if (Math.min(s1, s2) < seqMin && !e.demandeCollab)
            add('alerte', c.id, i, 'Séquence de travail', `Une séquence de ${D.fmtH(Math.min(s1, s2))} est trop courte (minimum ${D.fmtH(seqMin)}).`);
        }

        if (minutesNuit(e) > 0) add('info', c.id, i, 'Travail de nuit', `Travail entre 21h et 6h (${D.fmtH(minutesNuit(e))}) : exceptionnel, fait l'objet d'une majoration.`);

        if (i === 6 && !c.volontaireDimanche && !finSemaine)
          add('erreur', c.id, i, 'Dimanche', 'Travail le dimanche sans volontariat (fiche de souhaits).');
        if (estFerie(state, dates[i]) && !c.volontaireFerie && !c.volontaireDimanche && !finSemaine)
          add('erreur', c.id, i, 'Jour férié', `${D.joursFeries(year)[dates[i]] || 'Jour férié'} : le travail des jours fériés repose sur le volontariat.`);
      });

      // --- Repos quotidien (y compris avec le dimanche précédent) ---
      for (let i = 0; i < 7; i++) {
        const e = sem[i];
        const prev = i === 0 ? prec[6] : sem[i - 1];
        if (!estTravaille(e) || !estTravaille(prev) || !prev.fin || !e.debut) continue;
        const repos = (24 * 60 - D.toMin(prev.fin)) + D.toMin(e.debut);
        const min = (e.derogatoire || prev.derogatoire) ? REGLES.reposQuotidienDerogatoire : REGLES.reposQuotidienMin;
        if (repos < min) add('erreur', c.id, i, 'Repos quotidien', `Seulement ${D.fmtH(repos)} de repos depuis la veille (minimum ${D.fmtH(min)}).`);
      }

      // --- Jours travaillés et jours consécutifs ---
      const jours = sem.filter(estTravaille).length;
      if (jours > 6) add('erreur', c.id, null, 'Jours travaillés', `${jours} jours travaillés : interdiction de travailler plus de 6 jours.`);
      else if (jours === 6) {
        const precJours = prec.filter(estTravaille).length;
        add('alerte', c.id, null, 'Semaine de 6 jours', 'Répartition sur 6 jours : maximum 6 semaines par an, jamais 2 semaines de suite, et le 2e jour de repos est à reporter dans les 5 semaines suivantes.');
        if (precJours >= 6) add('erreur', c.id, null, 'Semaine de 6 jours', 'Deux semaines de 6 jours ne peuvent pas se succéder.');
      }
      const suite = [...prec, ...sem];
      let run = 0, maxRun = 0;
      suite.forEach(e => { run = estTravaille(e) ? run + 1 : 0; maxRun = Math.max(maxRun, run); });
      if (maxRun > REGLES.joursConsecutifsMax) add('erreur', c.id, null, 'Jours consécutifs', `${maxRun} jours de travail consécutifs (maximum 6, en tenant compte de la semaine précédente).`);

      // --- Dimanche travaillé : repos pris dans la même semaine ---
      if (estTravaille(sem[6])) {
        const reposLunSam = sem.slice(0, 6).filter(e => !estTravaille(e)).length;
        if (reposLunSam < 2 && !finSemaine)
          add('erreur', c.id, 6, 'Repos dimanche', 'Dimanche travaillé : les 2 jours de repos hebdomadaires doivent être pris du lundi au samedi de la même semaine.');
        if (c.souhaitDimanche === 'demi' && effectif(sem[6]) > 5 * 60)
          add('info', c.id, 6, 'Souhait dimanche', 'Le collaborateur a demandé à travailler le dimanche à la demi-journée.');
      }

      // --- Volume hebdomadaire ---
      const syn = syntheseSemaine(state, lundi, c);
      const eff = syn.effectif;
      if (eff > REGLES.semaineAbsolueMax) add('erreur', c.id, null, 'Durée hebdomadaire', `${D.fmtH(eff)} effectives : limite absolue de 48h.`);
      else if (eff > REGLES.semaineHauteExceptionnelle) add('erreur', c.id, null, 'Semaine haute', `${D.fmtH(eff)} : une semaine haute ne peut pas dépasser 44h.`);
      else if (eff > REGLES.semaineHauteMax) {
        const effPrec = syntheseSemaine(state, lundiPrec, c).effectif;
        const effPrec2 = syntheseSemaine(state, D.addDays(lundi, -14), c).effectif;
        const cpt = compteursAnnuels(state, c, year, lundi).semaines44;
        add('alerte', c.id, null, 'Semaine haute', `${D.fmtH(eff)} (> 42h) : possible 8 fois par an maximum (${cpt}/8 à date).`);
        if (cpt > REGLES.semainesHautes44MaxAn) add('erreur', c.id, null, 'Semaine haute', `Plus de 8 semaines à plus de 42h cette année (${cpt}).`);
        if (effPrec > REGLES.semaineHauteMax && effPrec2 > REGLES.semaineHauteMax) add('erreur', c.id, null, 'Semaine haute', 'Plus de 2 semaines consécutives au-delà de 42h.');
      }

      if (syn.absJours === 0 && !syn.semaineAZero && jours > 0) {
        const min = REGLES.presenceMinParJours[Math.min(jours, 5)];
        if (min && eff < min) add('alerte', c.id, null, 'Présence minimale', `Sur ${jours} jour(s), la présence minimale est de ${D.fmtH(min)} (ici ${D.fmtH(eff)}).`);
      }

      if (annualise && !syn.semaineAZero && syn.absJours === 0) {
        const contrat = c.contratH * 60;
        const lo = contrat * (1 - REGLES.variationTempsPartielAnnualise), hi = contrat * (1 + REGLES.variationTempsPartielAnnualise);
        if (eff < lo - 0.5 || eff > hi + 0.5) add('erreur', c.id, null, 'Temps partiel annualisé', `${D.fmtH(eff)} : la durée doit rester entre ${D.fmtH(lo)} et ${D.fmtH(hi)} (contrat ${c.contratH}h ± 10 %).`);
      }
      if (c.type === 'partiel' && eff > c.contratH * 60 * 1.1 + 0.5)
        add('alerte', c.id, null, 'Heures complémentaires', `${D.fmtH(eff)} pour un contrat de ${c.contratH}h : heures complémentaires au-delà de 10 %.`);

      if (syn.semaineAZero) {
        const limite = lundi.slice(0, 4) + '-' + REGLES.semaineAZeroLimite;
        if (lundi > limite && !sem.some(e => e && e.type === 'S0' && e.accordCollab))
          add('alerte', c.id, null, 'Semaine à 0', 'Après le 31 octobre, une semaine à 0 ne peut être planifiée qu\'avec l\'accord du collaborateur.');
      }

      // --- Dimanches non travaillés et week-ends (garanties annuelles) ---
      if (!finSemaine) {
        const cpt = compteursAnnuels(state, c, year, lundi);
        // Les semaines passées non saisies dans l'outil sont considérées comme non travaillées le week-end.
        const nonSaisis = dimanchesDeLAnnee(year).filter(d => d < dates[6] && !semainePlanifiee(state, D.monday(d), c.id));
        const mois = dates[6].slice(0, 7);
        const dm = cpt.dimanchesParMois[mois];
        const totalDimMois = dimanchesDuMois(mois).length;
        const futursMois = dimanchesDuMois(mois).filter(d => d > dates[6]).length;
        if (dm && futursMois === 0 && dm.travailles > 0 && dm.travailles >= totalDimMois)
          add('erreur', c.id, 6, 'Dimanche par mois', 'Au moins un dimanche par mois doit être non travaillé.');
        const dimRestants = dimanchesDeLAnnee(year).filter(d => d > dates[6]).length + nonSaisis.length;
        if (cpt.dimanchesNonTravailles + dimRestants < REGLES.dimanchesNonTravaillesMinAn)
          add('erreur', c.id, 6, 'Dimanches non travaillés', `Impossible d'atteindre 12 dimanches non travaillés sur l'année (${cpt.dimanchesNonTravailles} à date, ${dimRestants} restants).`);

        const t = D.quarter(dates[6]) - 1;
        const restantsTrim = dimanchesDeLAnnee(year).filter(d => d > dates[6] && D.quarter(d) - 1 === t).length
          + nonSaisis.filter(d => D.quarter(d) - 1 === t).length;
        const offTrim = cpt.weekendsParTrimestre[t];
        if (offTrim + restantsTrim < REGLES.weekendsNonTravaillesParTrimestre[0])
          add('erreur', c.id, null, 'Week-ends non travaillés', `Trimestre ${t + 1} : ${offTrim} week-end(s) non travaillé(s), il en faut au moins 2 par trimestre (CP compris).`);
        else if (offTrim + restantsTrim === REGLES.weekendsNonTravaillesParTrimestre[0] && restantsTrim > 0 && (estTravaille(sem[5]) || estTravaille(sem[6])))
          add('alerte', c.id, null, 'Week-ends non travaillés', `Trimestre ${t + 1} : les prochains week-ends doivent être libérés pour garantir 2 week-ends non travaillés.`);
      }
    });

    // --- Contrôle de couverture magasin ---
    return alertes;
  }

  function semainePlanifiee(state, lundi, collabId) {
    const p = state.plannings[lundi];
    return !!(p && p[collabId]);
  }

  function dimanchesDuMois(mois) {
    const [y, m] = mois.split('-').map(Number);
    const res = [];
    for (let d = 1; d <= 31; d++) {
      const dt = new Date(y, m - 1, d, 12);
      if (dt.getMonth() !== m - 1) break;
      if (dt.getDay() === 0) res.push(D.iso(dt));
    }
    return res;
  }
  function dimanchesDeLAnnee(year) {
    const res = [];
    for (let m = 1; m <= 12; m++) res.push(...dimanchesDuMois(year + '-' + String(m).padStart(2, '0')));
    return res;
  }

  const api = { segmentsDe, completer, activitePrincipale, REGLES, TYPES, TYPES_CONTRAT, estTravaille, estAbsence, effectif, amplitude, dureeCoupure, heuresAbsence, pauseRemuneree, reposSupDimanche, syntheseSemaine, compteursAnnuels, validerSemaine, semaineDe, estFerie, minutesNuit, dimanchesDuMois, dimanchesDeLAnnee };
  root.PL = Object.assign(root.PL || {}, { regles: api });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
