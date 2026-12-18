/* Interface de l'application de planning. */
{
  const { dates: D, regles: R, besoins: B, generateur: G, store: S } = window.PL;
  const $ = id => document.getElementById(id);
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const DANS_CADRE = (() => { try { return window.self !== window.top; } catch (e) { return true; } })();

  const TYPES_ABSENCE = [
    ['CP', 'Congé payé'], ['F', 'Formation'], ['RS', 'Repos supplémentaire dimanche'], ['MAL', 'Maladie'], ['ABS', 'Autre absence'],
    ['S0', 'Semaine à 0'], ['INDISPO', 'Indisponible (ne pas planifier)'],
    ['SOUHAIT_REPOS', 'Souhait : repos'], ['SOUHAIT_MATIN', 'Souhait : travailler le matin'], ['SOUHAIT_APREM', 'Souhait : travailler l\'après-midi']
  ];
  const LIB_ABSENCE = Object.fromEntries(TYPES_ABSENCE);

  // ---------- État ----------
  let state = S.charger();
  let stockageOK = true;
  try { localStorage.setItem('__t', '1'); localStorage.removeItem('__t'); } catch (e) { stockageOK = false; }
  const hot = window.claude && window.claude.hot;
  let lundi = D.monday(D.iso(new Date()));
  let jourCouverture = Math.min(5, D.weekday(D.iso(new Date())));
  let journal = [];

  function demarrer(data) {
    if (data && data.state) state = S.normaliser(data.state);
    if (data && data.lundi) lundi = data.lundi;
    if (!state) { state = S.demo(lundi); toast('Données de démonstration chargées : remplacez-les par votre équipe et vos enjeux.'); }
    if (hot && hot.snapshot) hot.snapshot(() => ({ state, lundi }));
    window.addEventListener('hashchange', rendre);
    rendre();
  }

  function sauver() {
    S.sauver(state);
  }

  function toast(msg) {
    document.querySelectorAll('.toast').forEach(x => x.remove());
    const t = document.createElement('div');
    t.className = 'toast'; t.textContent = msg; t.setAttribute('role', 'status');
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 3500);
  }

  // ---------- Navigation ----------
  const VUES = { planning: vuePlanning, enjeux: vueEnjeux, equipe: vueEquipe, absences: vueAbsences, compteurs: vueCompteurs, parametres: vueParametres, regles: vueRegles };
  function vueCourante() { const h = location.hash.slice(1); return VUES[h] ? h : 'planning'; }

  function rendre() {
    const v = vueCourante();
    document.querySelectorAll('#nav a').forEach(a => a.classList.toggle('on', a.getAttribute('href') === '#' + v));
    $('sem-date').value = lundi;
    $('titre').firstChild.textContent = state.parametres.nom || 'Planning magasin';
    $('sous-titre').textContent = 'Semaine ' + D.isoWeek(lundi) + ' – du ' + D.fmtDate(lundi) + ' au ' + D.fmtDate(D.addDays(lundi, 6)) + '/' + D.addDays(lundi, 6).slice(0, 4);
    $('vue').innerHTML = VUES[v]();
    if (VUES[v].apres) VUES[v].apres();
  }

  $('sem-prec').onclick = () => { lundi = D.addDays(lundi, -7); rendre(); };
  $('sem-suiv').onclick = () => { lundi = D.addDays(lundi, 7); rendre(); };
  $('sem-date').onchange = e => { if (e.target.value) { lundi = D.monday(e.target.value); rendre(); } };

  // ---------- Délégation d'événements ----------
  document.addEventListener('click', e => {
    const el = e.target.closest('[data-a]');
    if (!el) return;
    const a = el.dataset.a;
    if (ACTIONS[a]) { e.preventDefault(); ACTIONS[a](el); }
  });
  document.addEventListener('keydown', e => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('td.c[data-a]')) { e.preventDefault(); ACTIONS[e.target.dataset.a](e.target); }
  });
  document.addEventListener('change', e => {
    const el = e.target;
    if (el.dataset.besoin) {
      const [d, k] = el.dataset.besoin.split('|');
      state.besoins[d] = Object.assign({ ca: 0, commande: 0, passages: 0 }, state.besoins[d] || {});
      state.besoins[d][k] = Number(el.value) || 0;
      sauver(); rendre();
    } else if (el.dataset.collab) {
      const [id, k] = el.dataset.collab.split('|');
      const c = state.collaborateurs.find(x => x.id === id);
      if (!c) return;
      if (k === 'repos') {
        const j = Number(el.value);
        c.joursReposSouhaites = (c.joursReposSouhaites || []).filter(x => x !== j);
        if (el.checked) c.joursReposSouhaites.push(j);
      } else if (el.type === 'checkbox') c[k] = el.checked;
      else if (k === 'contratH') c[k] = Number(el.value) || 0;
      else c[k] = el.value;
      sauver();
      if (k === 'nom' || k === 'poste') rendre();
    } else if (el.dataset.param) {
      majParametre(el);
      sauver(); rendre();
    } else if (el.id === 'cpt-annee') {
      anneeCompteurs = Number(el.value); rendre();
    } else if (el.id === 'imp-fichier' || el.id === 'imp-json') {
      const f = el.files && el.files[0];
      if (!f) return;
      f.text().then(txt => {
        if (el.id === 'imp-json') importerJSON(txt);
        else { const n = el.dataset.cible === 'collab' ? S.importerCollaborateursCSV(state, txt) : S.importerBesoinsCSV(state, txt); sauver(); toast(n + ' ligne(s) importée(s).'); rendre(); }
      });
    }
  });

  function majParametre(el) {
    const p = state.parametres;
    const k = el.dataset.param;
    const v = el.type === 'checkbox' ? el.checked : el.value;
    const parts = k.split('.');
    let o = p;
    for (let i = 0; i < parts.length - 1; i++) o = o[parts[i]];
    const last = parts[parts.length - 1];
    o[last] = (el.type === 'number') ? Number(v) : v;
  }

  // ---------- Vue Planning ----------
  function alertesSemaine() { return R.validerSemaine(state, lundi); }

  function libelleEntree(e, c) {
    if (!e) return '<div class="s repos">Repos</div>';
    const t = R.TYPES[e.type] || { label: e.type };
    if (R.estTravaille(e)) {
      const coup = e.pauseDebut ? `<br><small>coupure ${esc(e.pauseDebut)}–${esc(e.pauseFin)}</small>` : '';
      const poste = e.poste && e.poste !== c.poste ? ` <small>${esc(e.poste)}</small>` : '';
      return `<div class="s ${e.type} ${esc(e.poste || c.poste)}">${e.verrou ? '<span class="lock" title="Verrouillé">🔒</span>' : ''}<span class="h">${esc(e.debut)}–${esc(e.fin)}</span>${poste}${coup}<br><small>${D.fmtH(R.effectif(e))}${e.type === 'F' ? ' · formation' : ''}</small></div>`;
    }
    return `<div class="s ${e.type}">${e.verrou ? '<span class="lock">🔒</span>' : ''}${esc(t.label)}${e.note ? '<br><small>' + esc(e.note) + '</small>' : ''}</div>`;
  }

  function vuePlanning() {
    const dates = D.weekDates(lundi);
    const plan = state.plannings[lundi];
    const collabs = state.collaborateurs.filter(c => c.actif !== false);
    const alertes = plan ? alertesSemaine() : [];
    const parCase = {};
    alertes.forEach(a => { if (a.collabId) { const k = a.collabId + '|' + (a.jour == null ? 'x' : a.jour); parCase[k] = parCase[k] === 'erreur' ? 'erreur' : a.niveau; } });
    const besoins = dates.map(d => B.besoinJour(state, d));

    // KPIs
    let besoinVente = 0, planVente = 0, besoinTot = 0, planTot = 0, ca = 0, contrats = 0;
    besoins.forEach((b, i) => {
      Object.entries(b.totalMinutes).forEach(([p, m]) => { besoinTot += m; if (p === 'Vente') besoinVente += m; });
      ca += Number((state.besoins[dates[i]] || {}).ca) || 0;
    });
    collabs.forEach(c => {
      contrats += c.contratH * 60;
      const sem = plan && plan[c.id];
      if (sem) sem.forEach(e => { if (e && e.type === 'T') { const m = R.effectif(e); planTot += m; if ((e.poste || c.poste) === 'Vente') planVente += m; } });
    });
    const nbErr = alertes.filter(a => a.niveau === 'erreur').length, nbAl = alertes.filter(a => a.niveau === 'alerte').length;
    const kpis = `<div class="kpis">
      <div class="kpi ${planVente < besoinVente * 0.95 ? 'bad' : 'good'}"><b>${D.fmtH(planVente)}</b><span>heures de vente planifiées, pour ${D.fmtH(besoinVente)} de besoin</span></div>
      <div class="kpi"><b>${planVente ? Math.round(ca / (planVente / 60)).toLocaleString('fr-FR') + ' €' : '–'}</b><span>CA prévu par heure de vente</span></div>
      <div class="kpi"><b>${D.fmtH(planTot)}</b><span>heures en magasin, pour ${D.fmtH(besoinTot)} de besoin et ${D.fmtH(contrats)} de contrats</span></div>
      <div class="kpi ${nbErr ? 'bad' : plan ? 'good' : ''}"><b>${plan ? nbErr + ' / ' + nbAl : '–'}</b><span>erreurs / alertes de règles sociales</span></div>
    </div>`;

    const bar = `<div class="bar">
      <button class="p" data-a="generer">Générer la semaine</button>
      <button data-a="copier-prec">Reprendre la semaine précédente</button>
      <button data-a="effacer" class="d">Effacer la semaine</button>
      <span class="sp"></span>
      <button data-a="export-csv">Exporter (CSV)</button>
      ${DANS_CADRE ? '' : '<button data-a="imprimer">Imprimer</button>'}
    </div>`;

    if (!collabs.length) return kpis + `<div class="empty">Ajoutez d'abord votre équipe dans l'onglet <a href="#equipe">Équipe</a>.</div>`;

    const entetes = dates.map((d, i) => {
      const b = besoins[i];
      const ferie = D.joursFeries(Number(d.slice(0, 4)))[d];
      return `<th class="j ${b.ouvert ? '' : 'ferme'}">${D.JOURS_COURTS[i]} ${D.fmtDate(d)}${ferie ? '<br><small>' + esc(ferie) + '</small>' : ''}${b.ouvert ? '' : '<br><small>fermé</small>'}</th>`;
    }).join('');
    const lignes = collabs.map(c => {
      const sem = (plan && plan[c.id]) || [null, null, null, null, null, null, null];
      const syn = R.syntheseSemaine(state, lundi, c);
      const erreurLigne = parCase[c.id + '|x'];
      const cells = sem.map((e, i) => {
        const niv = parCase[c.id + '|' + i];
        const html = libelleEntree(e, c).replace('class="s ', `class="s ${niv === 'erreur' ? 'err ' : niv === 'alerte' ? 'alt ' : ''}`);
        return `<td class="c" tabindex="0" data-a="editer" data-c="${esc(c.id)}" data-j="${i}" aria-label="${esc(c.nom)}, ${D.JOURS[i]}">${html}</td>`;
      }).join('');
      const ecart = syn.total - c.contratH * 60;
      return `<tr><td class="nom"><b>${esc(c.nom)}</b><span class="tag ${esc(c.poste)}">${esc(c.poste)}</span><span class="tag">${c.contratH}h · ${esc(R.TYPES_CONTRAT[c.type] || c.type)}</span>${c.volontaireDimanche ? '<span class="tag">dimanche</span>' : ''}</td>${cells}
        <td class="tot n ${erreurLigne === 'erreur' ? 'bad' : ''}"><b>${D.fmtH(syn.effectif)}</b>${syn.absences ? '<br><small>+ ' + D.fmtH(syn.absences) + ' abs.</small>' : ''}<br><small>${ecart >= 0 ? '+' : ''}${D.fmtH(ecart)} / contrat</small></td></tr>`;
    }).join('');
    const table = `<div class="scroll"><table class="plan"><thead><tr><th>Collaborateur</th>${entetes}<th class="n">Semaine</th></tr></thead><tbody>${lignes}</tbody></table></div>`;
    const info = plan ? '' : `<div class="note">Aucun planning pour cette semaine. Cliquez sur <b>Générer la semaine</b> pour une proposition conforme aux règles, ou sur une case pour saisir à la main.</div>`;

    return kpis + bar + info + table + blocCouverture(besoins, dates) + blocAlertes(alertes, collabs);
  }

  function blocCouverture(besoins, dates) {
    const i = jourCouverture;
    const b = besoins[i];
    const onglets = dates.map((d, k) => `<button data-a="jour-cov" data-j="${k}" ${k === i ? 'class="p"' : ''} ${besoins[k].ouvert ? '' : 'disabled'}>${D.JOURS_COURTS[k]}</button>`).join('');
    let corps = '<p class="mute">Magasin fermé ce jour-là.</p>';
    if (b.ouvert) {
      const cov = B.couvertureJour(state, lundi, i, b);
      const enj = state.besoins[dates[i]] || {};
      corps = `<p class="mute">CA prévu ${Number(enj.ca || 0).toLocaleString('fr-FR')} € · montant commandé ${Number(enj.commande || 0).toLocaleString('fr-FR')} € · ${Number(enj.passages || 0).toLocaleString('fr-FR')} passages caisse</p><div class="cov">` +
        Object.keys(b.postes).filter(p => b.totalMinutes[p] > 0 || (cov[p] || []).some(x => x > 0)).map(p => {
          const besoin = b.postes[p], pres = cov[p] || [];
          const max = Math.max(1, ...besoin, ...pres);
          const cols = b.creneaux.map((m, k) => {
            const manque = besoin[k] - pres[k] > 0.25;
            return `<div title="${D.toHHMM(m)} · besoin ${besoin[k].toFixed(1)} · présents ${pres[k].toFixed(1)}"><i class="${manque ? 'manque' : ''}" style="height:${(pres[k] / max * 100).toFixed(1)}%"></i><u style="bottom:${(besoin[k] / max * 100).toFixed(1)}%"></u></div>`;
          }).join('');
          const pl = Math.round(pres.reduce((a, x) => a + x, 0) * B.PAS);
          return `<div class="lbl"><b>${esc(p)}</b><br><small>${D.fmtH(pl)} / ${D.fmtH(b.totalMinutes[p])}</small></div><div><div class="cols ${esc(p)}">${cols}</div></div>`;
        }).join('') +
        `<div></div><div class="heures">${b.creneaux.filter(m => m % 120 === 0).map(m => `<span>${m / 60}h</span>`).join('')}</div></div>`;
    }
    return `<h2>Besoin et présence par créneau de 30 min</h2>
      <div class="row noprint">${onglets}</div>
      <p class="leg">Barres : personnes présentes<i></i> sous-effectif<i class="m"></i> · Trait : besoin<u></u></p>${corps}`;
  }

  function blocAlertes(alertes, collabs) {
    const nom = id => (collabs.find(c => c.id === id) || {}).nom || '';
    const ordre = { erreur: 0, alerte: 1, info: 2 };
    const tous = alertes.concat(journal.filter(j => j.lundi === lundi)).sort((a, b) => ordre[a.niveau] - ordre[b.niveau]);
    if (!state.plannings[lundi]) return '';
    if (!tous.length) return `<h2>Contrôle des règles</h2><div class="note">Aucun écart détecté sur cette semaine.</div>`;
    return `<h2>Contrôle des règles</h2><ul class="alertes">${tous.map(a => `<li class="${a.niveau}"><b>${a.collabId ? esc(nom(a.collabId)) + ' · ' : ''}${a.jour != null ? D.JOURS[a.jour] + ' · ' : ''}${esc(a.regle || 'Génération')}</b> – ${esc(a.message)}</li>`).join('')}</ul>`;
  }

  // ---------- Édition d'une case ----------
  function ouvrirEdition(collabId, jour) {
    const c = state.collaborateurs.find(x => x.id === collabId);
    const plan = state.plannings[lundi] = state.plannings[lundi] || {};
    const sem = plan[collabId] = plan[collabId] || [null, null, null, null, null, null, null];
    const e = sem[jour] || { type: 'R' };
    const b = B.besoinJour(state, D.addDays(lundi, jour));
    const types = [['R', 'Repos']].concat(Object.entries(R.TYPES).map(([k, v]) => [k, v.label]));
    const postes = state.parametres.postes || [];
    $('dlg-form').innerHTML = `
      <h3>${esc(c.nom)} · ${D.fmtDateLong(D.addDays(lundi, jour))}</h3>
      <div class="grid">
        <label>Type<select id="ed-type">${types.map(([k, l]) => `<option value="${k}" ${e.type === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
        <label>Poste<select id="ed-poste">${postes.map(p => `<option ${(e.poste || c.poste) === p ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select></label>
        <label>Début<input id="ed-debut" type="time" step="900" value="${esc(e.debut || (b.ouvert ? D.toHHMM(b.debut) : '09:00'))}"></label>
        <label>Fin<input id="ed-fin" type="time" step="900" value="${esc(e.fin || '17:00')}"></label>
        <label>Début de coupure<input id="ed-pd" type="time" step="900" value="${esc(e.pauseDebut || '')}"></label>
        <label>Fin de coupure<input id="ed-pf" type="time" step="900" value="${esc(e.pauseFin || '')}"></label>
      </div>
      <label class="chk"><input id="ed-verrou" type="checkbox" ${e.verrou ? 'checked' : ''}> Verrouiller (conservé lors d'une nouvelle génération)</label>
      <label class="chk"><input id="ed-demande" type="checkbox" ${e.demandeCollab ? 'checked' : ''}> À la demande / avec l'accord du collaborateur (coupure jusqu'à 2h, séquence courte)</label>
      <label class="chk"><input id="ed-derog" type="checkbox" ${e.derogatoire ? 'checked' : ''}> Horaire dérogatoire (inventaire, réimplantation : 2 jours max par an)</label>
      <label>Note<input id="ed-note" value="${esc(e.note || '')}"></label>
      <p class="mute" id="ed-calc"></p>
      <div class="act"><button type="button" class="d" data-a="ed-repos">Mettre en repos</button><span class="sp"></span><button type="button" data-a="ed-annuler">Annuler</button><button type="button" class="p" data-a="ed-ok">Enregistrer</button></div>`;
    $('dlg').dataset.c = collabId; $('dlg').dataset.j = jour;
    const calc = () => {
      const t = $('ed-type').value;
      const tmp = { type: t, debut: $('ed-debut').value, fin: $('ed-fin').value, pauseDebut: $('ed-pd').value, pauseFin: $('ed-pf').value };
      $('ed-calc').textContent = R.estTravaille(tmp) ? `Temps effectif : ${D.fmtH(R.effectif(tmp))} · amplitude ${D.fmtH(R.amplitude(tmp))} · pause rémunérée conseillée ${R.pauseRemuneree(tmp)} min` : '';
    };
    $('dlg-form').oninput = calc; calc();
    $('dlg').showModal();
  }

  function enregistrerEdition(repos) {
    const id = $('dlg').dataset.c, j = Number($('dlg').dataset.j);
    const sem = state.plannings[lundi][id];
    const t = $('ed-type').value;
    if (repos || t === 'R') sem[j] = null;
    else if (R.TYPES[t] && R.TYPES[t].travail) {
      sem[j] = { type: t, debut: $('ed-debut').value, fin: $('ed-fin').value, pauseDebut: $('ed-pd').value, pauseFin: $('ed-pf').value, poste: $('ed-poste').value };
    } else sem[j] = { type: t };
    if (sem[j]) {
      if ($('ed-verrou').checked) sem[j].verrou = true;
      if ($('ed-demande').checked) sem[j].demandeCollab = true;
      if ($('ed-derog').checked) sem[j].derogatoire = true;
      if ($('ed-note').value) sem[j].note = $('ed-note').value;
    }
    sauver();
    $('dlg').close();
    rendre();
  }

  // ---------- Actions ----------
  const ACTIONS = {
    generer() {
      const verrous = Object.values(state.plannings[lundi] || {}).some(s => s.some(e => e && e.verrou));
      const res = G.generer(state, lundi);
      state.plannings[lundi] = res.plan;
      journal = journal.filter(j => j.lundi !== lundi).concat(res.journal.map(j => Object.assign({ lundi }, j)));
      sauver(); rendre();
      toast('Planning généré' + (verrous ? ' (cases verrouillées conservées)' : '') + '.');
    },
    'copier-prec'() {
      const prec = state.plannings[D.addDays(lundi, -7)];
      if (!prec) { toast('Pas de planning la semaine précédente.'); return; }
      state.plannings[lundi] = JSON.parse(JSON.stringify(prec));
      sauver(); rendre(); toast('Semaine précédente reprise : vérifiez les absences et les alertes.');
    },
    effacer() {
      confirmer('Effacer le planning de la semaine ' + D.isoWeek(lundi) + ' ?', () => { delete state.plannings[lundi]; sauver(); rendre(); });
    },
    'export-csv'() { exporter('planning-semaine-' + lundi + '.csv', S.exporterPlanningCSV(state, lundi), 'text/csv'); },
    imprimer() { window.print(); },
    editer(el) { ouvrirEdition(el.dataset.c, Number(el.dataset.j)); },
    'ed-ok'() { enregistrerEdition(false); },
    'ed-repos'() { enregistrerEdition(true); },
    'ed-annuler'() { $('dlg').close(); },
    'jour-cov'(el) { jourCouverture = Number(el.dataset.j); rendre(); },
    'besoins-copier'() {
      D.weekDates(lundi).forEach(d => { const src = state.besoins[D.addDays(d, -7)]; if (src) state.besoins[d] = Object.assign({}, src); });
      sauver(); rendre(); toast('Enjeux recopiés depuis la semaine précédente.');
    },
    'besoins-n1'() {
      D.weekDates(lundi).forEach(d => { const src = state.besoins[D.addDays(d, -364)]; if (src) state.besoins[d] = Object.assign({}, src); });
      sauver(); rendre(); toast('Enjeux repris de la même semaine l\'an dernier (si saisis).');
    },
    'import-coller'(el) {
      const txt = $('imp-texte').value;
      const n = el.dataset.cible === 'collab' ? S.importerCollaborateursCSV(state, txt) : S.importerBesoinsCSV(state, txt);
      sauver(); toast(n + ' ligne(s) importée(s).'); rendre();
    },
    'collab-ajout'() {
      state.collaborateurs.push({ id: S.uid(), nom: 'Nouveau collaborateur', poste: (state.parametres.postes || ['Vente'])[0], contratH: 35, type: 'module', volontaireDimanche: false, souhaitDimanche: 'journee', joursReposSouhaites: [], actif: true });
      sauver(); rendre();
    },
    'collab-suppr'(el) {
      const c = state.collaborateurs.find(x => x.id === el.dataset.c);
      confirmer('Supprimer ' + c.nom + ' et ses absences ?', () => {
        state.collaborateurs = state.collaborateurs.filter(x => x.id !== c.id);
        state.absences = state.absences.filter(a => a.collabId !== c.id);
        sauver(); rendre();
      });
    },
    'abs-ajout'() {
      const a = { id: S.uid(), collabId: $('ab-c').value, type: $('ab-t').value, debut: $('ab-d').value, fin: $('ab-f').value || $('ab-d').value, heureDebut: $('ab-hd').value, heureFin: $('ab-hf').value, accordCollab: $('ab-acc').checked, note: $('ab-n').value };
      if (!a.collabId || !a.debut) { toast('Choisissez un collaborateur et une date.'); return; }
      if (a.fin < a.debut) { toast('La date de fin est avant la date de début.'); return; }
      state.absences.push(a); sauver(); rendre();
      toast('Ajouté. Régénérez les semaines concernées pour en tenir compte.');
    },
    'abs-suppr'(el) { state.absences = state.absences.filter(a => a.id !== el.dataset.id); sauver(); rendre(); },
    'json-export'() { exporter('planning-magasin-sauvegarde.json', JSON.stringify(state, null, 1), 'application/json'); },
    'demo'() { confirmer('Remplacer toutes les données par le jeu de démonstration ?', () => { state = S.demo(lundi); sauver(); rendre(); }); },
    'vider'() { confirmer('Effacer toutes les données (équipe, enjeux, plannings) ?', () => { state = S.etatVide(); sauver(); rendre(); }); },
    'poste-ajout'() {
      const v = ($('nouveau-poste').value || '').trim();
      if (!v || state.parametres.postes.includes(v)) return;
      state.parametres.postes.push(v); state.parametres.effectifMin[v] = 0; sauver(); rendre();
    },
    'copier-texte'() {
      const t = $('exp-texte');
      if (navigator.clipboard) navigator.clipboard.writeText(t.value).then(() => toast('Copié.'), () => { t.select(); toast('Sélectionné : faites Ctrl+C.'); });
      else { t.select(); }
    },
    'telecharger'(el) {
      try {
        const blob = new Blob(['\ufeff' + $('exp-texte').value], { type: el.dataset.mime });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob); a.download = el.dataset.nom;
        document.body.appendChild(a); a.click(); a.remove();
      } catch (e) { toast('Téléchargement impossible ici : utilisez Copier.'); }
    },
    'dlg-fermer'() { $('dlg').close(); },
    'conf-ok'() { $('dlg').close(); const f = confirmerCb; confirmerCb = null; if (f) f(); }
  };

  let confirmerCb = null;
  function confirmer(msg, cb) {
    confirmerCb = cb;
    $('dlg-form').innerHTML = `<h3>${esc(msg)}</h3><div class="act"><button type="button" data-a="dlg-fermer">Annuler</button><button type="button" class="p" data-a="conf-ok">Confirmer</button></div>`;
    $('dlg').showModal();
  }

  function exporter(nom, texte, mime) {
    $('dlg-form').innerHTML = `<h3>Exporter ${esc(nom)}</h3>
      <textarea id="exp-texte" readonly>${esc(texte)}</textarea>
      <div class="act"><button type="button" data-a="dlg-fermer">Fermer</button><button type="button" data-a="copier-texte">Copier</button><button type="button" class="p" data-a="telecharger" data-nom="${esc(nom)}" data-mime="${esc(mime)}">Télécharger</button></div>`;
    $('dlg').showModal();
  }

  function importerJSON(txt) {
    try {
      const s = JSON.parse(txt);
      if (!s || !Array.isArray(s.collaborateurs)) throw new Error('format');
      state = S.normaliser(s); sauver(); rendre(); toast('Sauvegarde restaurée.');
    } catch (e) { toast('Fichier de sauvegarde illisible.'); }
  }

  // ---------- Vue Enjeux ----------
  function vueEnjeux() {
    const dates = D.weekDates(lundi);
    const r = state.parametres.ratios;
    const postes = state.parametres.postes || [];
    let tot = { ca: 0, commande: 0, passages: 0 }, totH = {};
    const lignes = dates.map((d, i) => {
      const b = state.besoins[d] || {};
      const h = B.horairesJour(state, d);
      const bj = B.besoinJour(state, d);
      ['ca', 'commande', 'passages'].forEach(k => { tot[k] += Number(b[k]) || 0; });
      postes.forEach(p => { totH[p] = (totH[p] || 0) + (bj.totalMinutes[p] || 0); });
      const inp = k => `<input type="number" min="0" step="1" inputmode="numeric" data-besoin="${d}|${k}" value="${esc(b[k] != null ? b[k] : '')}" aria-label="${k} ${D.JOURS[i]}">`;
      return `<tr><td>${D.JOURS[i]} ${D.fmtDate(d)}${h.ouvert ? '' : ' <small class="mute">(fermé)</small>'}</td><td>${inp('ca')}</td><td>${inp('commande')}</td><td>${inp('passages')}</td>${postes.map(p => `<td class="n">${D.fmtH(bj.totalMinutes[p] || 0)}</td>`).join('')}</tr>`;
    }).join('');
    const fmt = n => Math.round(n).toLocaleString('fr-FR');
    return `<h2>Enjeux de la semaine</h2>
      <p class="mute">Les heures nécessaires sont calculées avec vos ratios de productivité (${fmt(r.caParHeureVente)} € de CA et ${fmt(r.commandeParHeure)} € commandés par heure de vente, ${fmt(r.passagesParHeureCaisse)} passages par heure de caisse), puis réparties sur la journée selon le profil de fréquentation, avec l'effectif minimum par poste. Réglages dans <a href="#parametres">Paramètres</a>.</p>
      <div class="bar"><button data-a="besoins-copier">Recopier la semaine précédente</button><button data-a="besoins-n1">Reprendre la même semaine N-1</button></div>
      <div class="scroll"><table><thead><tr><th>Jour</th><th>CA prévu (€)</th><th>Montant commandé (€)</th><th>Passages caisse</th>${postes.map(p => `<th class="n">Heures ${esc(p)}</th>`).join('')}</tr></thead>
      <tbody>${lignes}<tr><th>Total</th><th class="n">${fmt(tot.ca)} €</th><th class="n">${fmt(tot.commande)} €</th><th class="n">${fmt(tot.passages)}</th>${postes.map(p => `<th class="n">${D.fmtH(totH[p] || 0)}</th>`).join('')}</tr></tbody></table></div>
      ${blocImport('besoins', 'date;ca;montant_commande;passages_caisse\n04/01/2027;11500;3500;320\n05/01/2027;11800;3600;330')}`;
  }

  function blocImport(cible, exemple) {
    return `<h3>Importer un fichier (CSV, séparateur ; ou ,)</h3>
      <p class="mute">Colonnes attendues, dans n'importe quel ordre (export Excel « CSV » accepté) :</p>
      <pre class="note">${esc(exemple)}</pre>
      <div class="row"><label style="flex:1 1 260px">Fichier<input id="imp-fichier" data-cible="${cible === 'collab' ? 'collab' : 'besoins'}" type="file" accept=".csv,.txt"></label></div>
      <label>…ou collez le contenu ici<textarea id="imp-texte" placeholder="${esc(exemple.split('\n')[0])}"></textarea></label>
      <div class="bar"><button data-a="import-coller" data-cible="${cible === 'collab' ? 'collab' : 'besoins'}">Importer le texte collé</button></div>`;
  }

  // ---------- Vue Équipe ----------
  function vueEquipe() {
    const postes = state.parametres.postes || [];
    const lignes = state.collaborateurs.map(c => {
      const f = k => `data-collab="${esc(c.id)}|${k}"`;
      return `<tr>
        <td><input ${f('nom')} value="${esc(c.nom)}" aria-label="Nom"></td>
        <td><select ${f('poste')} aria-label="Poste">${postes.map(p => `<option ${c.poste === p ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select></td>
        <td><input ${f('contratH')} type="number" min="0" max="48" step="0.5" value="${c.contratH}" aria-label="Heures contrat" style="width:80px"></td>
        <td><select ${f('type')} aria-label="Type de contrat">${Object.entries(R.TYPES_CONTRAT).map(([k, v]) => `<option value="${k}" ${c.type === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></td>
        <td><label class="chk"><input type="checkbox" ${f('volontaireDimanche')} ${c.volontaireDimanche ? 'checked' : ''}> volontaire</label>
            <select ${f('souhaitDimanche')} aria-label="Souhait dimanche"><option value="journee" ${c.souhaitDimanche !== 'demi' ? 'selected' : ''}>journée</option><option value="demi" ${c.souhaitDimanche === 'demi' ? 'selected' : ''}>demi-journée</option></select></td>
        <td><label class="chk"><input type="checkbox" ${f('volontaireFerie')} ${c.volontaireFerie ? 'checked' : ''}> volontaire</label></td>
        <td><div class="row" style="gap:4px">${D.JOURS_COURTS.slice(0, 6).map((j, i) => `<label class="chk" style="margin:0"><input type="checkbox" ${f('repos')} value="${i}" ${(c.joursReposSouhaites || []).includes(i) ? 'checked' : ''}>${j}</label>`).join('')}</div></td>
        <td><input ${f('heureDebutMin')} type="time" value="${esc(c.heureDebutMin || '')}" aria-label="Pas avant"><input ${f('heureFinMax')} type="time" value="${esc(c.heureFinMax || '')}" aria-label="Pas après" style="margin-top:4px"></td>
        <td><label class="chk"><input type="checkbox" ${f('actif')} ${c.actif !== false ? 'checked' : ''}> actif</label><button class="d" data-a="collab-suppr" data-c="${esc(c.id)}">Supprimer</button></td></tr>`;
    }).join('');
    return `<h2>Équipe</h2>
      <p class="mute">Le type de contrat détermine les règles : temps partiel annualisé (± 10 % du contrat, journées de 5h minimum), contrat fin de semaine (hors garanties dimanche / week-end). Le travail du dimanche et des jours fériés est réservé aux volontaires.</p>
      <div class="bar"><button class="p" data-a="collab-ajout">Ajouter un collaborateur</button></div>
      ${state.collaborateurs.length ? `<div class="scroll"><table style="min-width:1150px"><thead><tr><th>Nom</th><th>Poste</th><th>Contrat (h)</th><th>Type</th><th>Dimanche</th><th>Fériés</th><th>Repos souhaités</th><th>Pas avant / après</th><th></th></tr></thead><tbody>${lignes}</tbody></table></div>` : '<div class="empty">Aucun collaborateur.</div>'}
      ${blocImport('collab', 'nom;poste;contrat_h;type;volontaire_dimanche\nMartin Alice;Vente;35;module;oui\nPetit Bruno;Caisse;27;annualise;non')}`;
  }

  // ---------- Vue Absences ----------
  function vueAbsences() {
    const collabs = state.collaborateurs;
    const nom = id => (collabs.find(c => c.id === id) || {}).nom || '?';
    const liste = state.absences.slice().sort((a, b) => a.debut.localeCompare(b.debut));
    return `<h2>Absences, formations et souhaits</h2>
      <p class="mute">Congés, formations et indisponibilités sont respectés à la génération. Les souhaits (repos, matin, après-midi) sont pris en compte autant que le besoin le permet.</p>
      <div class="grid">
        <label>Collaborateur<select id="ab-c">${collabs.map(c => `<option value="${esc(c.id)}">${esc(c.nom)}</option>`).join('')}</select></label>
        <label>Type<select id="ab-t">${TYPES_ABSENCE.map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select></label>
        <label>Du<input id="ab-d" type="date" value="${lundi}"></label>
        <label>Au<input id="ab-f" type="date" value="${lundi}"></label>
        <label>Heure début (formation)<input id="ab-hd" type="time"></label>
        <label>Heure fin (formation)<input id="ab-hf" type="time"></label>
        <label>Note<input id="ab-n"></label>
        <label class="chk" style="align-self:end"><input id="ab-acc" type="checkbox"> Accord du collaborateur</label>
      </div>
      <div class="bar" style="margin-top:12px"><button class="p" data-a="abs-ajout">Ajouter</button></div>
      ${liste.length ? `<div class="scroll"><table><thead><tr><th>Collaborateur</th><th>Type</th><th>Du</th><th>Au</th><th>Note</th><th></th></tr></thead><tbody>${liste.map(a => `<tr><td>${esc(nom(a.collabId))}</td><td>${esc(LIB_ABSENCE[a.type] || a.type)}${a.type === 'F' && a.heureDebut ? ' ' + esc(a.heureDebut) + '–' + esc(a.heureFin) : ''}</td><td>${D.fmtDate(a.debut)}</td><td>${D.fmtDate(a.fin || a.debut)}</td><td>${esc(a.note || '')}${a.accordCollab ? ' <span class="tag">accord</span>' : ''}</td><td><button class="d" data-a="abs-suppr" data-id="${esc(a.id)}">Retirer</button></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">Rien de saisi.</div>'}`;
  }

  // ---------- Vue Compteurs ----------
  let anneeCompteurs = Number(lundi.slice(0, 4));
  function vueCompteurs() {
    const an = anneeCompteurs;
    const lignes = state.collaborateurs.filter(c => c.actif !== false).map(c => {
      const k = R.compteursAnnuels(state, c, an);
      const fs = c.type === 'fin_semaine';
      // rouge seulement si le trimestre est (presque) entièrement saisi et sous le minimum de 2
      const wk = k.weekendsParTrimestre.map((n, t) => `<span class="${!fs && n < 2 && k.semainesParTrimestre[t] >= 12 ? 'pill' : 'pill i'}" title="${k.semainesParTrimestre[t]} semaine(s) saisie(s)">${n}</span>`).join(' ');
      return `<tr><td><b>${esc(c.nom)}</b><br><small>${c.contratH}h · ${esc(R.TYPES_CONTRAT[c.type])}</small></td>
        <td class="n">${D.fmtH(k.effectif)}<br><small>+ ${D.fmtH(k.absences)} abs.</small></td>
        <td class="n">${D.fmtH(k.objectifAnnuel)}<br><small>${k.semainesPlanifiees} sem. saisies</small></td>
        <td class="n">${k.dimanchesTravailles}<br><small>${D.fmtH(k.heuresDimanche)} majorées 150 %</small></td>
        <td class="n">${fs ? '–' : k.dimanchesNonTravailles}</td>
        <td class="n">${fs ? '–' : k.reposSupAcquis.toLocaleString('fr-FR') + ' j'}</td>
        <td>${wk}<br><small>${k.weekendsNonTravailles} sur l'année (min. 12)</small></td>
        <td class="n">${k.semaines44} / 8</td>
        <td class="n">${k.semaines6j} / 6</td>
        <td class="n">${k.feriesTravailles}</td>
        <td class="n">${k.derogatoires} / 2</td></tr>`;
    }).join('');
    return `<h2>Compteurs annuels</h2>
      <div class="bar"><label style="width:140px">Année<select id="cpt-annee">${[an - 1, an, an + 1].map(y => `<option ${y === an ? 'selected' : ''}>${y}</option>`).join('')}</select></label></div>
      <p class="mute">Calculés sur les semaines saisies dans l'outil. Repos supplémentaires : 0,5 j de 1 à 15 dimanches, 1 j de 16 à 25, 1,5 j au-delà, à prendre avant le 31 décembre de l'année suivante. Week-ends non travaillés : 2 à 4 par trimestre (CP compris).</p>
      <div class="scroll"><table style="min-width:1050px"><thead><tr><th>Collaborateur</th><th class="n">Heures effectives</th><th class="n">Objectif annuel (1607h prorata)</th><th class="n">Dimanches travaillés</th><th class="n">Dimanches libres</th><th class="n">Repos sup. acquis</th><th>Week-ends libres T1 T2 T3 T4</th><th class="n">Semaines > 42h</th><th class="n">Semaines 6 jours</th><th class="n">Fériés travaillés</th><th class="n">Jours dérogatoires</th></tr></thead><tbody>${lignes}</tbody></table></div>`;
  }

  // ---------- Vue Paramètres ----------
  function vueParametres() {
    const p = state.parametres;
    const n = (k, v, extra) => `<input type="number" data-param="${k}" value="${esc(v)}" ${extra || 'min="0"'}>`;
    const horaires = p.horaires.map((h, i) => `<tr><td>${D.JOURS[i]}</td><td><input type="checkbox" data-param="horaires.${i}.ouvert" ${h.ouvert ? 'checked' : ''} aria-label="Ouvert ${D.JOURS[i]}"></td><td><input type="time" data-param="horaires.${i}.debut" value="${esc(h.debut)}" aria-label="Ouverture"></td><td><input type="time" data-param="horaires.${i}.fin" value="${esc(h.fin)}" aria-label="Fermeture"></td></tr>`).join('');
    const heures = []; for (let h = 6; h <= 22; h++) heures.push(h);
    const profil = (nom, lib) => `<tr><th>${lib}</th>${heures.map(h => `<td><input type="number" min="0" data-param="profils.${nom}.${h}" value="${p.profils[nom][h] || 0}" style="width:52px;padding:4px" aria-label="${lib} ${h}h"></td>`).join('')}</tr>`;
    return `<h2>Magasin</h2>
      <div class="grid"><label>Nom du magasin<input data-param="nom" value="${esc(p.nom)}"></label>
      <label>Coupure repas planifiée (min)${n('pauseRepas', p.pauseRepas, 'min="30" max="60" step="15"')}</label>
      <label class="chk" style="align-self:end"><input type="checkbox" data-param="ouvertureFeries" ${p.ouvertureFeries ? 'checked' : ''}> Ouvert les jours fériés</label></div>
      <h3>Horaires d'ouverture</h3>
      <div class="scroll"><table style="max-width:560px"><thead><tr><th>Jour</th><th>Ouvert</th><th>Ouverture</th><th>Fermeture</th></tr></thead><tbody>${horaires}</tbody></table></div>
      <h2>Productivité et besoins</h2>
      <div class="grid">
        <label>CA par heure de vente (€)${n('ratios.caParHeureVente', p.ratios.caParHeureVente)}</label>
        <label>Montant commandé par heure de vente (€)${n('ratios.commandeParHeure', p.ratios.commandeParHeure)}</label>
        <label>Passages par heure de caisse${n('ratios.passagesParHeureCaisse', p.ratios.passagesParHeureCaisse)}</label>
        ${(p.postes || []).map(x => `<label>Effectif minimum ${esc(x)}${n('effectifMin.' + x, (p.effectifMin || {})[x] || 0)}</label>`).join('')}
        <label>Heures fixes Logistique / jour${n('heuresFixesJour.Logistique', (p.heuresFixesJour || {}).Logistique || 0, 'min="0" step="0.5"')}</label>
        <label>Logistique : de<input type="time" data-param="fenetreLogistique.debut" value="${esc(p.fenetreLogistique.debut)}"></label>
        <label>Logistique : à<input type="time" data-param="fenetreLogistique.fin" value="${esc(p.fenetreLogistique.fin)}"></label>
      </div>
      <div class="row" style="margin-top:10px"><label style="width:220px">Nouveau poste<input id="nouveau-poste"></label><button data-a="poste-ajout" style="align-self:end">Ajouter le poste</button><span class="mute">Postes : ${(p.postes || []).map(esc).join(', ')}</span></div>
      <h3>Profil de fréquentation (poids par heure)</h3>
      <p class="mute">Répartit les heures nécessaires sur la journée. Mettez les heures de pointe plus haut ; seules les proportions comptent.</p>
      <div class="scroll"><table><thead><tr><th></th>${heures.map(h => `<th>${h}h</th>`).join('')}</tr></thead><tbody>${profil('semaine', 'Lun–Ven')}${profil('samedi', 'Samedi')}${profil('dimanche', 'Dimanche')}</tbody></table></div>
      <h2>Sauvegarde</h2>
      <p class="mute">${stockageOK ? 'Les données sont enregistrées dans ce navigateur, sur cet appareil.' : 'Ce navigateur n\'autorise pas l\'enregistrement local : exportez une sauvegarde avant de fermer la page.'} Exportez régulièrement une sauvegarde pour la conserver ou la transmettre.</p>
      <div class="bar"><button class="p" data-a="json-export">Exporter une sauvegarde</button><label style="width:280px">Restaurer une sauvegarde<input id="imp-json" type="file" accept=".json"></label></div>
      <div class="bar"><button data-a="demo">Charger les données de démonstration</button><button class="d" data-a="vider">Tout effacer</button></div>`;
  }

  // ---------- Vue Règles ----------
  function vueRegles() {
    const bloc = (t, items) => `<h3>${t}</h3><ul>${items.map(i => `<li>${i}</li>`).join('')}</ul>`;
    return `<div class="regles"><h2>Règles appliquées par l'outil</h2>
      <p class="mute">Issues de l'accord temps de travail magasin (suivi en heures, au 1er janvier 2024) et des règles du travail du dimanche. Erreur = règle non respectée ; alerte = point à vérifier ou exception possible.</p>
      ${bloc('Durée du travail', ['1607 h par an pour un temps plein présent toute l\'année (hors CP), au prorata du contrat.', 'Amplitude maximale de 12h, coupure comprise ; 8h pour la MER et les HSC qui débutent avant 7h00.', 'Journée de 3h minimum, 5h pour un annualisé (sauf demande ou accord du collaborateur, ou dimanche).', 'Si la coupure fait 1h ou moins, une des deux séquences peut faire 2h minimum.', 'Horaires dérogatoires (inventaires, réimplantations), 2 jours par an : 12h de travail, 13h d\'amplitude, 9h de repos quotidien.'])}
      ${bloc('Semaine', ['5 jours travaillés ; 6 jours possible 6 semaines par an, jamais deux semaines de suite.', 'Jamais plus de 6 jours consécutifs (contrôlé avec la semaine précédente).', 'Semaine basse : moins de 35h. Semaine haute : 35h à 42h ; jusqu\'à 44h 8 fois par an, 2 semaines consécutives maximum, 48h absolu.', 'Présence minimale : 29h sur 5 jours, 24h sur 4, 18h sur 3, 12h sur 2, 5h sur 1.', 'Temps partiel annualisé : ± 10 % de l\'horaire contrat chaque semaine ; 1 à 2 semaines à 0 possibles par an, et après le 31 octobre seulement avec l\'accord du collaborateur.'])}
      ${bloc('Repos et pauses', ['2 jours de repos hebdomadaires, dont au moins une journée entière.', '11h de repos consécutives entre deux journées.', 'Une seule coupure dépointée, de 30 min à 1h (jusqu\'à 2h sur demande du collaborateur), départ entre 11h et 14h.', 'Pause rémunérée : environ 10 min pour une séquence de moins de 6h, 20 min consécutives à partir de 6h.'])}
      ${bloc('Dimanche, jours fériés et week-ends', ['Dimanche et jours fériés uniquement sur volontariat (sauf contrats fin de semaine).', 'Roulement équitable entre volontaires : le générateur choisit d\'abord ceux qui ont le moins de dimanches travaillés.', 'Dimanche travaillé : les 2 jours de repos sont pris du lundi au samedi de la même semaine.', '12 dimanches non travaillés par an (CP compris), dont au moins 1 par mois.', '12 week-ends non travaillés par an, 2 à 4 par trimestre (CP compris).', 'Majoration : 150 % le dimanche, 200 % un dimanche férié (non cumulables).', 'Repos supplémentaires : 0,5 j (1 à 15 dimanches), 1 j (16 à 25), 1,5 j (plus de 25), à prendre avant le 31 décembre de l\'année suivante.'])}
      ${bloc('Autres', ['Travail de nuit (21h–6h) exceptionnel et majoré : signalé en information.', 'Flexibilité rentrée des classes (3h le matin ou le soir) : à saisir comme souhait au moins 5 semaines à l\'avance.'])}
      <h3>Hypothèses de l'outil</h3><ul><li>Les semaines non saisies dans l'outil comptent comme des week-ends et dimanches non travaillés.</li><li>Un jour de congé compte pour 1/5 de l'horaire contrat dans le total de la semaine.</li><li>Les seuils sont regroupés dans <code>js/rules.js</code> (objet <code>REGLES</code>) pour être ajustés facilement.</li></ul></div>`;
  }

  // Démarrage (avec reprise d'état si la page est rechargée par une nouvelle version)
  if (hot && hot.ready) hot.ready(d => demarrer(d || {})); else demarrer((hot && hot.data) || {});
}
