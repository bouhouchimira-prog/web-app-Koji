import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'package:koji/app/koji_web_api_client.dart';

final marketplaceRepositoryProvider = Provider<MarketplaceRepository>((ref) {
  return MarketplaceRepository(ref.read(kojiWebApiClientProvider));
});

/// Talks to koji-web's Radar des Chantiers endpoints on behalf of the
/// logged-in particulier (see KojiWebApiClient for why this goes over HTTP
/// to koji-web rather than straight to Supabase). Rows are returned as
/// `Map<String, dynamic>` — same convention as the rest of this app's client
/// repositories (see client_repository.dart).
class MarketplaceRepository {
  MarketplaceRepository(this._api);
  final KojiWebApiClient _api;

  /// "Mes demandes" — every chantier the particulier has published.
  Future<List<Map<String, dynamic>>> getMyOffers() async {
    final data = await _api.get('/api/chantier-offres') as Map<String, dynamic>;
    return (data['offres'] as List? ?? const [])
        .cast<Map<String, dynamic>>();
  }

  Future<Map<String, dynamic>> getOfferDetail(String offerId) async {
    final data =
        await _api.get('/api/chantier-offres/$offerId') as Map<String, dynamic>;
    return data['offre'] as Map<String, dynamic>;
  }

  /// « Vos projets » : chantiers, demandes et brouillons du particulier. La
  /// réponse est rendue entière (`bonjour`, `projets`, `attendus`) ; tous les
  /// textes affichés viennent du site.
  Future<Map<String, dynamic>> getProjets() async {
    return await _api.get('/api/client/projets') as Map<String, dynamic>;
  }

  /// « Propositions reçues » pour une demande : `projet`, `titre`,
  /// `propositions` (dans l'ordre du site), `vide`, `note`.
  Future<Map<String, dynamic>> getPropositions(String offerId) async {
    return await _api.get(
      '/api/client/projets/${Uri.encodeComponent(offerId)}',
    ) as Map<String, dynamic>;
  }

  /// « Choisir cette entreprise » sur la comparaison (maquette CLI-01) :
  /// les autres entreprises sont prévenues et leurs jetons rendus par le
  /// site. Renvoie la comparaison à jour (même forme que le GET).
  Future<Map<String, dynamic>> choisirEntreprise(
      String offerId, String entrepriseUserId) async {
    return await _api.patchJson(
      '/api/client/projets/${Uri.encodeComponent(offerId)}',
      {'action': 'choisir', 'entrepriseUserId': entrepriseUserId},
    ) as Map<String, dynamic>;
  }

  /// « Retirer ma demande » : la demande quitte le Radar, les entreprises
  /// positionnées sont prévenues. Renvoie la comparaison à jour.
  Future<Map<String, dynamic>> retirerDemande(String offerId) async {
    return await _api.patchJson(
      '/api/client/projets/${Uri.encodeComponent(offerId)}',
      const {'action': 'retirer'},
    ) as Map<String, dynamic>;
  }

  // --- Koji Client · signer, suivre, payer (maquette CLI-02) --------------
  // Gabarit web : app/client/chantier/[id]/page.jsx et lib/chantier-client.js.
  // Tous les libellés et montants viennent du site, déjà formatés.

  /// Un devis ou chantier du particulier : `devis`, `chantier`, `paiements`,
  /// `documents`, `contact`… (GET /api/client/chantier/{quoteId}).
  Future<Map<String, dynamic>> getChantierClient(String quoteId) async {
    return await _api.get(
      '/api/client/chantier/${Uri.encodeComponent(quoteId)}',
    ) as Map<String, dynamic>;
  }

  /// Signature depuis l'onglet Devis : cases et image PNG (data URL). Renvoie
  /// `{ ok, exemplaire: { envoye }, vue }`, `vue` ayant la forme du GET.
  Future<Map<String, dynamic>> signerDevisClient(
    String quoteId, {
    required bool mentionTva,
    required bool demandeExpresse,
    required bool consent,
    required String signature,
    // Empreinte de la version lue (`version.empreinte` du GET, PRO-03.6) :
    // le serveur refuse (409) une version qui n'est plus la dernière envoyée.
    String empreinte = '',
  }) async {
    return await _api.postJson(
      '/api/client/chantier/${Uri.encodeComponent(quoteId)}/signer',
      {
        'mentionTva': mentionTva,
        'demandeExpresse': demandeExpresse,
        'consent': consent,
        'signature': signature,
        if (empreinte.isNotEmpty) 'empreinte': empreinte,
      },
    ) as Map<String, dynamic>;
  }

  /// « Me rétracter » depuis l'onglet Devis (PRO-03.7) : même règle que le
  /// lien de signature. Renvoie `{ ok, vue }`, `vue` ayant la forme du GET.
  Future<Map<String, dynamic>> retracterDevisClient(String quoteId) async {
    return await _api.postJson(
      '/api/client/chantier/${Uri.encodeComponent(quoteId)}/retractation',
      const {},
    ) as Map<String, dynamic>;
  }

  /// « Paiements » de tous les chantiers : `groupes`, `aPayer`, `vide`,
  /// `note` (GET /api/client/paiements).
  Future<Map<String, dynamic>> getPaiementsClient() async {
    return await _api.get('/api/client/paiements') as Map<String, dynamic>;
  }

  /// Un fichier de l'espace client (devis, facture, PV, décennale), lu avec
  /// la session. Seuls les chemins /api/client/ du site sont acceptés : la
  /// session ne part jamais ailleurs.
  Future<Uint8List> getFichierClient(String chemin) {
    final uri = Uri.tryParse(chemin);
    if (uri == null || uri.hasScheme || !uri.path.startsWith('/api/client/')) {
      throw KojiWebApiException(400, 'Document indisponible.');
    }
    return _api.getBytes(uri.path,
        query: uri.queryParameters.isEmpty ? null : uri.queryParameters);
  }

  /// « Signaler quelque chose » sur un chantier avant la réception : arrive
  /// à l'entreprise comme une alerte (POST /api/urgent-alerts, session).
  Future<void> signalerChantier({
    required String quoteId,
    required String projectId,
    required String message,
  }) {
    final nom = _api.accountFirstName;
    return _api.postJson('/api/urgent-alerts', {
      'source': 'client',
      'type': 'autre',
      'message': message,
      'quoteId': quoteId,
      'projectId': projectId,
      'taskIds': const <String>[],
      if (nom.isNotEmpty) 'senderName': nom,
    });
  }

  /// « Signaler un problème » après la réception, pendant la garantie de
  /// parfait achèvement : l'entreprise le reçoit comme une réserve proposée
  /// par le client (POST /api/client/reserves, formulaire comme le site,
  /// photo JPEG, PNG ou WebP facultative). Renvoie `{ reserve: { numero,
  /// titre, creeLe } }` ; les refus du site (avant réception, garantie
  /// terminée, photo) arrivent en [KojiWebApiException].
  /// Pendant les travaux aussi (audit du 1er déc., n° 17) : « Signaler
  /// quelque chose » devient une réserve proposée, avec [type] (autre,
  /// degat, fuite, incendie, urgence) et les ouvrages concernés [taskIds].
  Future<Map<String, dynamic>> signalerReserveClient({
    required String quoteId,
    required String texte,
    String lieu = '',
    String type = '',
    List<String> taskIds = const [],
    Uint8List? photo,
    String typePhoto = 'image/jpeg',
  }) async {
    final extension = switch (typePhoto) {
      'image/png' => 'png',
      'image/webp' => 'webp',
      _ => 'jpg',
    };
    return await _api.postMultipart(
      '/api/client/reserves',
      champs: {
        'quoteId': quoteId,
        'texte': texte,
        'lieu': lieu,
        if (type.isNotEmpty) 'type': type,
        if (taskIds.isNotEmpty) 'taskIds': taskIds.join(','),
      },
      fichier: photo,
      typeFichier: photo == null ? '' : typePhoto,
      nomFichier: 'photo.$extension',
    ) as Map<String, dynamic>;
  }

  // ─── Onglet Chantier (fonctions du site gardées, audit n° 19 à 22) ───

  /// « Valider l'ouvrage » terminé par l'équipe (PATCH /api/client/tasks).
  Future<void> validerOuvrageClient(String taskId) => _api.patchJson(
      '/api/client/tasks', {'taskId': taskId, 'action': 'client-validate'});

  /// Notes, photos et réponses d'un ouvrage (GET /api/task-replies).
  Future<List<Map<String, dynamic>>> getFilOuvrage(String taskId) async {
    final data = await _api.get(
            '/api/task-replies?taskId=${Uri.encodeQueryComponent(taskId)}')
        as Map<String, dynamic>;
    return ((data['documents'] as List?) ?? const [])
        .whereType<Map<String, dynamic>>()
        .toList();
  }

  /// Ajoute une note, une photo ou un document sur un ouvrage
  /// (POST /api/client/task-notes) ; [url] : le fichier en `data:`.
  Future<Map<String, dynamic>> envoyerNoteOuvrage({
    required String taskId,
    required String projectId,
    String type = 'Note',
    String titre = '',
    String texte = '',
    String nomFichier = '',
    String url = '',
  }) async {
    final court = texte.length > 60 ? texte.substring(0, 60) : texte;
    final data = await _api.postJson('/api/client/task-notes', {
      'taskId': taskId,
      'projectId': projectId,
      'type': type,
      'title': titre.isNotEmpty ? titre : (court.isNotEmpty ? court : type),
      'fileName': nomFichier,
      'url': url,
      'notes': texte,
    }) as Map<String, dynamic>;
    final doc = data['document'];
    return doc is Map<String, dynamic> ? doc : const {};
  }

  /// Sous-traitants présentés par l'entreprise, à accepter (PRO-14.1).
  Future<List<Map<String, dynamic>>> getSousTraitance(String quoteId) async {
    final data = await _api.get(
            '/api/client/sous-traitance?quoteId=${Uri.encodeQueryComponent(quoteId)}')
        as Map<String, dynamic>;
    return ((data['contrats'] as List?) ?? const [])
        .whereType<Map<String, dynamic>>()
        .toList();
  }

  /// « Vos signalements » d'un chantier (audit outils n° 25) : numéro,
  /// titre, détail, état (proposee, a_faire, faite, levee) et libellé.
  Future<List<Map<String, dynamic>>> getSignalementsClient(
      String quoteId) async {
    final data = await _api.get(
            '/api/client/reserves?quoteId=${Uri.encodeQueryComponent(quoteId)}')
        as Map<String, dynamic>;
    return ((data['signalements'] as List?) ?? const [])
        .whereType<Map<String, dynamic>>()
        .toList();
  }

  Future<void> repondreSousTraitance(String quoteId, String id, bool accord) =>
      _api.postJson('/api/client/sous-traitance',
          {'quoteId': quoteId, 'id': id, 'accord': accord});

  /// Demande de l'entreprise pour publier la réalisation (PRO-02.6), ou nul.
  Future<Map<String, dynamic>?> getAccordRealisation(String quoteId) async {
    final data = await _api.get(
            '/api/client/realisation-accord?quoteId=${Uri.encodeQueryComponent(quoteId)}')
        as Map<String, dynamic>;
    final d = data['demande'];
    return d is Map<String, dynamic> ? d : null;
  }

  Future<void> repondreAccordRealisation(String quoteId, bool accord) =>
      _api.postJson('/api/client/realisation-accord',
          {'quoteId': quoteId, 'accord': accord});

  /// SMS et e-mails de l'entreprise sur le chantier (GET /api/project-messages).
  Future<List<Map<String, dynamic>>> getMessagesProjet(String projectId) async {
    final data = await _api.get(
            '/api/project-messages?projectId=${Uri.encodeQueryComponent(projectId)}')
        as Map<String, dynamic>;
    return ((data['messages'] as List?) ?? const [])
        .whereType<Map<String, dynamic>>()
        .toList();
  }

  /// « Donner votre avis » une fois le PV signé ou la facture de solde
  /// émise (POST /api/client/avis) : note globale de 1 à 5, critères notés,
  /// texte, accord pour publier les photos avant / après. Un avis par
  /// chantier ; renvoie `{ avis }`.
  Future<Map<String, dynamic>> donnerAvisClient({
    required String quoteId,
    required int note,
    Map<String, int> criteres = const {},
    String texte = '',
    bool accordPhotos = false,
  }) async {
    return await _api.postJson('/api/client/avis', {
      'quoteId': quoteId,
      'note': note,
      'criteres': criteres,
      'texte': texte,
      'accordPhotos': accordPhotos,
    }) as Map<String, dynamic>;
  }

  /// Entreprises that positioned themselves on this offer (read-only here —
  /// accepting/declining a position is a later step of the plan).
  Future<List<Map<String, dynamic>>> getPositions(String offerId) async {
    final data = await _api.get(
      '/api/marketplace/offres/$offerId/positionner',
    ) as Map<String, dynamic>;
    return (data['positionnements'] as List? ?? const [])
        .cast<Map<String, dynamic>>();
  }

  /// One turn of the AI publishing assistant (gabarit web :
  /// app/client/radar/new/page.jsx's sendToEngine). `turns` must be the
  /// FULL conversation so far ({role, text}), not just the latest message —
  /// koji-web rebuilds the whole prompt from it on every call.
  Stream<SseEvent> sendChatTurn({
    required List<Map<String, dynamic>> turns,
    required String conversationId,
    String? draftId,
    List<String> photos = const [],
    String prenom = '',
    Map<String, dynamic>? donnees,
  }) {
    return _api.postSse('/api/radar-chat', {
      'turns': turns,
      'conversationId': conversationId,
      if (draftId != null && draftId.isNotEmpty) 'draftId': draftId,
      'photos': photos,
      'prenom': prenom,
      // Visiteur sans compte : le brouillon gardé par l'app, renvoyé par le
      // site à chaque tour (`donnees` de l'évènement done).
      if (donnees != null) 'donnees': donnees,
    });
  }

  /// Fetches the finished draft once the assistant calls terminer_collecte
  /// (SSE "done" event, finished: true) — its `data` is the recap shown to
  /// the particulier before launching the expertise.
  /// Proposition de Koji acceptée ou retirée depuis le panneau « Votre
  /// projet » (PATCH /api/radar-chat/draft/{id}, maquette PRO-13.5) :
  /// [action] « accepter » ou « retirer ». Renvoie le panneau à jour.
  Future<Map<String, dynamic>> repondreProposition(
      String draftId, String cle, String action) async {
    final data = await _api.patchJson(
      '/api/radar-chat/draft/${Uri.encodeComponent(draftId)}',
      {'proposition': cle, 'action': action},
    ) as Map<String, dynamic>;
    final projet = data['projet'];
    return projet is Map ? Map<String, dynamic>.from(projet) : const {};
  }

  Future<Map<String, dynamic>> getChatDraft(String draftId) async {
    final data =
        await _api.get('/api/radar-chat/draft/$draftId') as Map<String, dynamic>;
    return (data['draft'] as Map<String, dynamic>?) ?? const {};
  }

  /// POST /api/expertise-koji — turns the recap answers into priced
  /// ouvrages (never shown to the particulier) + conseils + an estimated
  /// delay. Returns the full body: expertiseId, metier, description,
  /// breakdown, delaiEstimeJours, conseils, missingPriceItems.
  /// [remplace] : l'analyse précédente, que le serveur supprime si elle
  /// n'a jamais été publiée (relance, audit D5).
  Future<Map<String, dynamic>> launchExpertise({
    required Map<String, dynamic> answers,
    List<String> photos = const [],
    String? remplace,
  }) async {
    final data = await _api.postJson('/api/expertise-koji', {
      'answers': answers,
      'photos': photos,
      if (remplace != null && remplace.isNotEmpty) 'remplaceExpertiseId': remplace,
    }) as Map<String, dynamic>;
    return data;
  }

  /// POST /api/chantier-offres — publishes the offer for entreprises to see.
  /// [consentement] : la case « J'accepte les conditions… » du récapitulatif.
  /// [details] : les réponses relues au récapitulatif (sans photos).
  /// La ville et le code postal suffisent (maquette PRO-13.5) : [address]
  /// reste vide, l'adresse exacte est demandée quand le particulier confirme
  /// une visite (voir [respondRdv]). [budget] est facultatif, "" = aucun.
  Future<Map<String, dynamic>> publishOffer({
    required String expertiseId,
    required List<String> conseilsSelectionnes,
    required String description,
    required String metier,
    String address = '',
    String city = '',
    String postalCode = '',
    double? lat,
    double? lon,
    String budget = '',
    List<String> photos = const [],
    String? conversationId,
    bool consentement = false,
    Map<String, dynamic>? details,
    String? draftId,
  }) async {
    final data = await _api.postJson('/api/chantier-offres', {
      'consentement': consentement,
      'expertiseId': expertiseId,
      'conseilsSelectionnes': conseilsSelectionnes,
      'photos': photos,
      'description': description,
      'metier': metier,
      'address': address,
      'city': city,
      'postalCode': postalCode,
      'lat': lat,
      'lon': lon,
      'budget': budget.trim(),
      if (conversationId != null) 'conversationId': conversationId,
      // Ce que l'assistant a recueilli, relu au récapitulatif, pour les
      // entreprises (lot D, audit A1) ; le brouillon publié quitte « Vos
      // projets » (A3).
      if (details != null) 'details': details,
      if (draftId != null && draftId.isNotEmpty) 'draftId': draftId,
    }) as Map<String, dynamic>;
    return data['offre'] as Map<String, dynamic>;
  }

  // --- Détail d'une demande : messagerie, RDV, photos, paiement ---------
  // Gabarit web : app/client/radar/[id]/page.jsx, lu en entier. Les
  // "conversations" (une par entreprise) ne sont PAS un endpoint à part :
  // le site les reconstruit lui-même en groupant messages par
  // entrepriseUserId — ce repository fait pareil, voir
  // marketplace_offer_detail_screen.dart.

  /// Tous les fils de discussion de cette offre (toutes entreprises
  /// confondues, à regrouper par entrepriseUserId côté écran).
  Future<List<Map<String, dynamic>>> getMessages(String offerId) async {
    final data = await _api.get(
      '/api/marketplace/offres/$offerId/messages',
    ) as Map<String, dynamic>;
    return (data['messages'] as List? ?? const [])
        .cast<Map<String, dynamic>>();
  }

  Future<Map<String, dynamic>> sendMessage(
    String offerId, {
    required String entrepriseUserId,
    required String message,
  }) async {
    final data = await _api.postJson('/api/marketplace/offres/$offerId/messages', {
      'entrepriseUserId': entrepriseUserId,
      'message': message,
    }) as Map<String, dynamic>;
    return data['message'] as Map<String, dynamic>;
  }

  /// Photo ou PDF joint dans le fil Radar avec cette entreprise (audit du
  /// 1er déc., ligne 20) : `piece` = { nom, dataUrl }, [message] facultatif.
  Future<Map<String, dynamic>> sendPiece(
    String offerId, {
    required String entrepriseUserId,
    required Map<String, String> piece,
    String message = '',
  }) async {
    final data = await _api.postJson('/api/marketplace/offres/$offerId/messages', {
      'entrepriseUserId': entrepriseUserId,
      'message': message,
      'piece': piece,
    }) as Map<String, dynamic>;
    return data['message'] as Map<String, dynamic>;
  }

  /// Photo ou PDF joint dans un fil « devis:<id> » ou « kojipage:<id> »
  /// (POST /api/client/messages).
  Future<Map<String, dynamic>> sendFilPiece(
      String fil, Map<String, String> piece,
      {String message = ''}) async {
    final data = await _api.postJson('/api/client/messages', {
      'fil': fil,
      'message': message,
      'piece': piece,
    }) as Map<String, dynamic>;
    return (data['message'] as Map?)?.cast<String, dynamic>() ?? const {};
  }

  /// Proposition de visite par le particulier. Demande publiée avec la ville
  /// seule : [adresseExacte] est exigée (sinon 400, code
  /// « adresse_requise »), comme pour accepter une visite.
  Future<Map<String, dynamic>> proposeRdv(
    String offerId, {
    required String entrepriseUserId,
    required DateTime rdvDate,
    String adresseExacte = '',
  }) async {
    final data = await _api.postJson('/api/marketplace/offres/$offerId/messages', {
      'entrepriseUserId': entrepriseUserId,
      'kind': 'rdv_proposal',
      'rdvDate': rdvDate.toIso8601String(),
      if (adresseExacte.trim().isNotEmpty) 'adresseExacte': adresseExacte.trim(),
    }) as Map<String, dynamic>;
    return data['message'] as Map<String, dynamic>;
  }

  /// Réponse à une proposition de visite. Demande publiée avec la ville
  /// seule : [adresseExacte] est exigée pour accepter (sinon 400, code
  /// « adresse_requise ») et n'est donnée qu'à cette entreprise.
  Future<Map<String, dynamic>> respondRdv(
    String offerId, {
    required String entrepriseUserId,
    required String respondsToId,
    required bool accepted,
    String adresseExacte = '',
  }) async {
    final data = await _api.postJson('/api/marketplace/offres/$offerId/messages', {
      'entrepriseUserId': entrepriseUserId,
      'kind': 'rdv_response',
      'respondsToId': respondsToId,
      'rdvStatus': accepted ? 'accepted' : 'declined',
      if (accepted && adresseExacte.trim().isNotEmpty)
        'adresseExacte': adresseExacte.trim(),
    }) as Map<String, dynamic>;
    return data['message'] as Map<String, dynamic>;
  }

  Future<Map<String, dynamic>> grantPhotos(
    String offerId, {
    required String entrepriseUserId,
  }) async {
    final data = await _api.postJson('/api/marketplace/offres/$offerId/messages', {
      'entrepriseUserId': entrepriseUserId,
      'kind': 'photo_grant',
    }) as Map<String, dynamic>;
    return data['message'] as Map<String, dynamic>;
  }

  /// La carte de visite Koji d'une entreprise : un PDF, jamais un lien
  /// externe — la route exige le cookie de session (voir
  /// app/api/marketplace/offres/[id]/entreprise-card/route.js), qu'un
  /// navigateur externe n'a pas. On récupère les octets nous-mêmes et on
  /// les affiche avec `printing` (même façon que les devis, voir
  /// features/signature/client_devis_pdf.dart).
  Future<Uint8List> getEntrepriseCardPdf(
    String offerId, {
    required String entrepriseUserId,
  }) {
    return _api.getBytes(
      '/api/marketplace/offres/$offerId/entreprise-card',
      query: {'entrepriseUserId': entrepriseUserId, 'preview': '1'},
    );
  }

  Future<List<Map<String, dynamic>>> getPaiements(String offerId) async {
    final data = await _api.get(
      '/api/marketplace/offres/$offerId/paiement',
    ) as Map<String, dynamic>;
    return (data['paiements'] as List? ?? const [])
        .cast<Map<String, dynamic>>();
  }

  /// Ouvre une session Stripe Checkout pour cette échéance — l'URL est à
  /// ouvrir dans le navigateur (jamais de clé Stripe côté app).
  Future<String> checkoutPaiement(String offerId, String paiementId) async {
    final data = await _api.postJson(
      '/api/marketplace/offres/$offerId/paiement/$paiementId/checkout',
      const {},
    ) as Map<String, dynamic>;
    return data['url'] as String;
  }

  Future<Map<String, dynamic>> validatePaiement(
    String offerId,
    String paiementId,
  ) async {
    final data = await _api.postJson(
      '/api/marketplace/offres/$offerId/paiement/$paiementId/valider',
      const {},
    ) as Map<String, dynamic>;
    return data['paiement'] as Map<String, dynamic>;
  }

  // --- Boîte de réception "Messages" -------------------------------------
  // Gabarit web : app/client/messages/page.jsx. Attention, ce n'est PAS la
  // même chose que la messagerie par devis (ClientChatScreen, table Supabase
  // quote_messages) : /client/messages sur le site regroupe les conversations
  // Radar des Chantiers (entreprise ↔ particulier à propos d'une offre, AVANT
  // tout devis), via /api/client/messages — un simple regroupement de ce qui
  // existe déjà dans db.chantierOffreMessages, pas un nouveau stockage.

  // Chaque fil porte `type` (« radar », « devis », « kojipage ») et `cle`
  // (« <demande>:<entreprise> », « devis:<quoteId> », « kojipage:<leadId> »).
  Future<List<Map<String, dynamic>>> getClientMessages() async {
    final data = await _api.get('/api/client/messages') as Map<String, dynamic>;
    return (data['conversations'] as List? ?? const [])
        .cast<Map<String, dynamic>>();
  }

  /// Message dans un fil qui n'est pas du Radar (devis signé ou envoyé,
  /// demande KojiPage) : POST /api/client/messages { fil, message }, avec
  /// la session du site. Les fils du Radar passent par [sendMessage].
  Future<Map<String, dynamic>> sendFilMessage(String fil, String message) async {
    final data = await _api.postJson('/api/client/messages', {
      'fil': fil,
      'message': message,
    }) as Map<String, dynamic>;
    return (data['message'] as Map<String, dynamic>?) ?? const {};
  }

  /// Réponse à une visite proposée dans un fil KojiPage. L'adresse exacte
  /// est exigée pour accepter quand le fil la demande (400, code
  /// « adresse_requise »), comme dans le Radar.
  Future<Map<String, dynamic>> respondRdvFil(
    String fil, {
    required String respondsToId,
    required bool accepted,
    String adresseExacte = '',
  }) async {
    final data = await _api.postJson('/api/client/messages', {
      'fil': fil,
      'kind': 'rdv_response',
      'respondsToId': respondsToId,
      'rdvStatus': accepted ? 'accepted' : 'declined',
      if (accepted && adresseExacte.trim().isNotEmpty)
        'adresseExacte': adresseExacte.trim(),
    }) as Map<String, dynamic>;
    return (data['message'] as Map<String, dynamic>?) ?? const {};
  }

  Future<List<Map<String, dynamic>>> getNotifications() async {
    final data = await _api.get('/api/notifications') as Map<String, dynamic>;
    return (data['notifications'] as List? ?? const [])
        .cast<Map<String, dynamic>>();
  }

  Future<void> markNotificationRead(String id) {
    return _api.patchJson('/api/notifications', {'id': id, 'action': 'read'});
  }

  Future<void> markAllNotificationsRead() {
    return _api.patchJson('/api/notifications', {'action': 'read-all'});
  }

  Future<void> deleteNotification(String id) {
    return _api.patchJson('/api/notifications', {'id': id, 'action': 'delete'});
  }

  /// Paramètres › Notifications (maquette CLI-06) : les quatre familles sur
  /// le téléphone (devis, chantier, messages, paiements), « Par e-mail
  /// aussi » (email) et « Masquer le contenu sur l'écran verrouillé »
  /// (masquerContenu). Gabarit : /api/client/notifications/preferences.
  Future<Map<String, bool>> getNotificationPreferences() async {
    final data = await _api.get('/api/client/notifications/preferences')
        as Map<String, dynamic>;
    return _preferences(data['preferences']);
  }

  /// Enregistre un ou plusieurs réglages ; renvoie tous les réglages.
  Future<Map<String, bool>> updateNotificationPreferences(
      Map<String, bool> changements) async {
    final data = await _api.patchJson(
            '/api/client/notifications/preferences', changements)
        as Map<String, dynamic>;
    return _preferences(data['preferences']);
  }

  static Map<String, bool> _preferences(dynamic brut) => {
        if (brut is Map)
          for (final e in brut.entries)
            if (e.value is bool) '${e.key}': e.value as bool,
      };

  // --- Profil, paramètres (gabarit web : app/client/profil/page.jsx,
  // components/SettingsPanel.jsx, lus en entier) --------------------------
  // Attention : ces champs (personal/pro/profileKind/mot de passe) vivent
  // dans le même système cookie que tout ce qui précède (lib/particulier-
  // users.js), PAS dans la table Supabase `users` que lit/écrit l'écran
  // Profil actuel de l'app (userRepositoryProvider.updateClientProfile) —
  // même écart que pour la connexion (voir koji_web_api_client.dart).

  Future<Map<String, dynamic>> getClientProfile() async {
    final data = await _api.get('/api/client/profile') as Map<String, dynamic>;
    return data['user'] as Map<String, dynamic>;
  }

  Future<Map<String, dynamic>> updateClientProfile({
    Map<String, dynamic>? personal,
    String? profileKind,
    Map<String, dynamic>? pro,
    String? password,
    String? currentPassword,
    // Mon logement (CLI-03) : plus de 2 ans (vrai, faux ou nul : « Je ne
    // sais pas »). Envoyé seulement si [envoyerLogement].
    bool? plusDeDeuxAns,
    bool envoyerLogement = false,
  }) async {
    final data = await _api.patchJson('/api/client/profile', {
      if (personal != null) 'personal': personal,
      if (envoyerLogement) 'logement': {'plusDeDeuxAns': plusDeDeuxAns},
      if (profileKind != null) 'profileKind': profileKind,
      if (pro != null) 'pro': pro,
      if (password != null) 'password': password,
      if (currentPassword != null) 'currentPassword': currentPassword,
    }) as Map<String, dynamic>;
    return data['user'] as Map<String, dynamic>;
  }

  /// Export RGPD (article 20) — renvoie les octets d'un fichier JSON à
  /// enregistrer/partager, jamais affiché directement.
  Future<Uint8List> getAccountExportJson() async {
    final data = await _api.get('/api/account/export') as Map<String, dynamic>;
    final bytes = const Utf8Encoder().convert(
      const JsonEncoder.withIndent('  ').convert(data['export']),
    );
    return Uint8List.fromList(bytes);
  }

  /// Demande de suppression de compte (RGPD article 17) — traitée
  /// manuellement par l'équipe koji, jamais une suppression instantanée.
  Future<void> requestAccountDeletion(String reason) {
    return _api.postJson('/api/account/deletion-request', {
      'reason': reason,
      'accountType': 'particulier',
    });
  }

  Future<void> sendSupportReport(String message) {
    return _api.postJson('/api/support/report', {
      'message': message,
      'accountType': 'particulier',
    });
  }
}
