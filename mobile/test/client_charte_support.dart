import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/testing.dart';

import 'package:koji/app/koji_web_api_client.dart';
import 'package:koji/features/marketplace/repository/marketplace_repository.dart';

// Outils communs aux tests de l'app Koji (charte Client) : polices de la
// charte, cadre téléphone des images de référence, session du site simulée.

/// DM Sans et Shippori Mincho, comme dans l'app, pour les images de référence.
Future<void> chargerPolicesClient() async {
  Future<ByteData> lire(String fichier) => File('assets/fonts/$fichier')
      .readAsBytes()
      .then((b) => ByteData.view(b.buffer));
  final sans = FontLoader('DMSans');
  for (final f in ['Regular', 'Medium', 'SemiBold', 'Bold']) {
    sans.addFont(lire('DMSans-$f.ttf'));
  }
  await sans.load();
  await (FontLoader('ShipporiMincho')
        ..addFont(lire('ShipporiMincho-SemiBold.ttf')))
      .load();
}

/// Cadre téléphone des maquettes : 390 × 844, densité 3.
void cadreTelephone(WidgetTester tester) {
  tester.view.physicalSize = const Size(390 * 3, 844 * 3);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
}

/// Session du site ouverte, sans réseau : tout appel qui partirait vraiment
/// fait échouer le test.
class ApiConnectee extends KojiWebApiClient {
  ApiConnectee()
      : super(
          httpClient: MockClient((request) async {
            fail('Appel réseau inattendu en test : ${request.url}');
          }),
        );

  @override
  bool get isLoggedIn => true;
}

/// Le dépôt du site simulé : données fournies par le test, chaque appel
/// noté dans [appels] (« nom:argument »), rien ne part sur le réseau.
class DepotSimule extends MarketplaceRepository {
  DepotSimule({
    this.fils = const [],
    this.notifications = const [],
    this.profil = const {},
    this.chantier = const {},
    this.paiements = const {},
    this.reponseSignature = const {},
    this.erreurEnvoi,
    this.erreurLecture,
  }) : super(ApiConnectee());

  List<Map<String, dynamic>> fils;
  List<Map<String, dynamic>> notifications;
  Map<String, dynamic> profil;

  /// Réponse de /api/client/chantier/{id} et de /api/client/paiements.
  Map<String, dynamic> chantier;
  Map<String, dynamic> paiements;

  /// Réponse de …/signer.
  Map<String, dynamic> reponseSignature;

  /// Erreur renvoyée par les lectures (chantier, paiements), quand donnée.
  Object? erreurLecture;

  /// Derniers champs envoyés à …/signer.
  Map<String, dynamic>? signatureEnvoyee;

  /// Erreur renvoyée par les envois (messages, profil…), quand donnée.
  Object? erreurEnvoi;

  final appels = <String>[];

  /// Derniers champs envoyés à /api/client/profile.
  Map<String, dynamic>? profilEnvoye;

  Future<T> _envoi<T>(String appel, T resultat) async {
    appels.add(appel);
    if (erreurEnvoi != null) throw erreurEnvoi!;
    return resultat;
  }

  @override
  Future<List<Map<String, dynamic>>> getClientMessages() async => fils;

  @override
  Future<List<Map<String, dynamic>>> getNotifications() async => notifications;

  @override
  Future<Map<String, dynamic>> getClientProfile() async => profil;

  @override
  Future<void> markNotificationRead(String id) => _envoi('lu:$id', null);

  @override
  Future<void> markAllNotificationsRead() => _envoi('tout-lu', null);

  @override
  Future<void> deleteNotification(String id) => _envoi('supprime:$id', null);

  @override
  Future<Map<String, dynamic>> sendMessage(String offerId,
          {required String entrepriseUserId, required String message}) =>
      _envoi('message:$offerId:$entrepriseUserId:$message', {});

  /// Le site exige l'adresse exacte pour accepter une visite (demande
  /// publiée avec la ville seule) : refus 400 « adresse_requise » sans elle.
  bool adresseExigee = false;

  @override
  Future<Map<String, dynamic>> respondRdv(String offerId,
      {required String entrepriseUserId,
      required String respondsToId,
      required bool accepted,
      String adresseExacte = ''}) {
    if (accepted && adresseExigee && adresseExacte.trim().length < 6) {
      appels.add('rdv-refusé:$respondsToId');
      throw KojiWebApiException(
          400,
          "Indiquez l'adresse exacte du chantier : elle est donnée à cette "
          'entreprise seulement, pour la visite.',
          code: 'adresse_requise');
    }
    return _envoi(
        'rdv:$respondsToId:$accepted'
        '${adresseExacte.isEmpty ? '' : ':$adresseExacte'}',
        {});
  }

  @override
  Future<Map<String, dynamic>> grantPhotos(String offerId,
          {required String entrepriseUserId}) =>
      _envoi('photos:$offerId:$entrepriseUserId', {});

  @override
  Future<Map<String, dynamic>> proposeRdv(String offerId,
      {required String entrepriseUserId,
      required DateTime rdvDate,
      String adresseExacte = ''}) {
    if (adresseExigee && adresseExacte.trim().length < 6) {
      appels.add('proposition-refusée');
      throw KojiWebApiException(
          400,
          "Indiquez l'adresse exacte du chantier : elle est donnée à cette "
          'entreprise seulement, pour la visite.',
          code: 'adresse_requise');
    }
    return _envoi(
        'proposition:$offerId:$entrepriseUserId'
        '${adresseExacte.isEmpty ? '' : ':$adresseExacte'}',
        {});
  }

  // Fils devis et KojiPage (POST /api/client/messages).
  @override
  Future<Map<String, dynamic>> sendFilMessage(String fil, String message) =>
      _envoi('fil:$fil:$message', {});

  // Pièces jointes (audit messagerie n° 20).
  @override
  Future<Map<String, dynamic>> sendPiece(String offerId,
          {required String entrepriseUserId,
          required Map<String, String> piece,
          String message = ''}) =>
      _envoi('piece:$offerId:$entrepriseUserId:${piece['nom']}', {});

  @override
  Future<Map<String, dynamic>> sendFilPiece(
          String fil, Map<String, String> piece,
          {String message = ''}) =>
      _envoi('piece-fil:$fil:${piece['nom']}', {});

  @override
  Future<Map<String, dynamic>> respondRdvFil(String fil,
      {required String respondsToId,
      required bool accepted,
      String adresseExacte = ''}) {
    if (accepted && adresseExigee && adresseExacte.trim().length < 6) {
      appels.add('rdv-refusé:$respondsToId');
      throw KojiWebApiException(
          400,
          "Indiquez l'adresse exacte du chantier : elle est donnée à cette "
          'entreprise seulement, pour la visite.',
          code: 'adresse_requise');
    }
    return _envoi(
        'rdv-fil:$fil:$respondsToId:$accepted'
        '${adresseExacte.isEmpty ? '' : ':$adresseExacte'}',
        {});
  }

  // « Choisir cette entreprise », « Retirer ma demande ».
  @override
  Future<Map<String, dynamic>> choisirEntreprise(
          String offerId, String entrepriseUserId) =>
      _envoi('choisir:$offerId:$entrepriseUserId', {});

  @override
  Future<Map<String, dynamic>> retirerDemande(String offerId) =>
      _envoi('retirer:$offerId', {});

  @override
  Future<Map<String, dynamic>> updateClientProfile({
    Map<String, dynamic>? personal,
    String? profileKind,
    Map<String, dynamic>? pro,
    String? password,
    String? currentPassword,
    bool? plusDeDeuxAns,
    bool envoyerLogement = false,
  }) {
    profilEnvoye = {
      if (personal != null) 'personal': personal,
      if (profileKind != null) 'profileKind': profileKind,
      if (pro != null) 'pro': pro,
      if (password != null) 'password': password,
      if (currentPassword != null) 'currentPassword': currentPassword,
      if (envoyerLogement) 'logement': {'plusDeDeuxAns': plusDeDeuxAns},
    };
    return _envoi('profil', profil);
  }

  @override
  Future<Uint8List> getAccountExportJson() =>
      _envoi('export', Uint8List.fromList('{}'.codeUnits));

  @override
  Future<void> requestAccountDeletion(String reason) =>
      _envoi('suppression', null);

  @override
  Future<void> sendSupportReport(String message) =>
      _envoi('signalement:$message', null);

  @override
  Future<Map<String, dynamic>> getChantierClient(String quoteId) async {
    appels.add('chantier:$quoteId');
    if (erreurLecture != null) throw erreurLecture!;
    return chantier;
  }

  @override
  Future<Map<String, dynamic>> getPaiementsClient() async {
    appels.add('paiements');
    if (erreurLecture != null) throw erreurLecture!;
    return paiements;
  }

  @override
  Future<Map<String, dynamic>> signerDevisClient(
    String quoteId, {
    required bool mentionTva,
    required bool demandeExpresse,
    required bool consent,
    required String signature,
    String empreinte = '',
  }) {
    signatureEnvoyee = {
      'mentionTva': mentionTva,
      'demandeExpresse': demandeExpresse,
      'consent': consent,
      'signature': signature,
      if (empreinte.isNotEmpty) 'empreinte': empreinte,
    };
    return _envoi('signer:$quoteId', reponseSignature);
  }

  // Onglet Chantier (audit n° 17, 19 à 22) : données fournies par le test.
  List<Map<String, dynamic>> sousTraitance = const [];
  Map<String, dynamic>? accordRealisation;
  List<Map<String, dynamic>> messagesProjet = const [];
  Map<String, List<Map<String, dynamic>>> filsOuvrages = {};

  /// Derniers champs envoyés par « Signaler quelque chose ».
  Map<String, dynamic>? signalement;

  @override
  Future<List<Map<String, dynamic>>> getSousTraitance(String quoteId) async =>
      sousTraitance;

  /// Réponse de GET /api/client/reserves (« Vos signalements »).
  List<Map<String, dynamic>> signalements = const [];

  @override
  Future<List<Map<String, dynamic>>> getSignalementsClient(
          String quoteId) async =>
      signalements;

  @override
  Future<void> repondreSousTraitance(String quoteId, String id, bool accord) =>
      _envoi('sous-traitance:$id:$accord', null);

  @override
  Future<Map<String, dynamic>?> getAccordRealisation(String quoteId) async =>
      accordRealisation;

  @override
  Future<void> repondreAccordRealisation(String quoteId, bool accord) =>
      _envoi('realisation:$quoteId:$accord', null);

  @override
  Future<List<Map<String, dynamic>>> getMessagesProjet(String projectId) async =>
      messagesProjet;

  @override
  Future<List<Map<String, dynamic>>> getFilOuvrage(String taskId) async =>
      filsOuvrages[taskId] ?? const [];

  @override
  Future<void> validerOuvrageClient(String taskId) =>
      _envoi('valider:$taskId', null);

  @override
  Future<Map<String, dynamic>> envoyerNoteOuvrage({
    required String taskId,
    required String projectId,
    String type = 'Note',
    String titre = '',
    String texte = '',
    String nomFichier = '',
    String url = '',
  }) =>
      _envoi('note:$taskId:$type:$texte', <String, dynamic>{});

  @override
  Future<Map<String, dynamic>> signalerReserveClient({
    required String quoteId,
    required String texte,
    String lieu = '',
    String type = '',
    List<String> taskIds = const [],
    Uint8List? photo,
    String typePhoto = 'image/jpeg',
  }) {
    signalement = {
      'texte': texte,
      'type': type,
      'taskIds': taskIds,
      'photo': photo?.length,
    };
    return _envoi('reserve:$quoteId:$texte', {
      'reserve': {'numero': 'R2', 'titre': texte},
    });
  }

  @override
  Future<void> signalerChantier({
    required String quoteId,
    required String projectId,
    required String message,
  }) =>
      _envoi('alerte:$quoteId:$projectId:$message', null);
}

/// Pas de session du site, et pas de réseau non plus.
class ApiDeconnectee extends KojiWebApiClient {
  ApiDeconnectee()
      : super(
          httpClient: MockClient((request) async {
            fail('Appel réseau inattendu en test : ${request.url}');
          }),
        );

  @override
  bool get isLoggedIn => false;
}
