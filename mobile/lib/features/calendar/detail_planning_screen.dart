import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'data/calendar_event_model.dart';
import 'data/calendar_repository.dart';
import 'data/compagnons_evenement.dart';
import 'package:koji/apps/entreprise/pro_home/pro_da.dart';

class DetailPlanningScreen extends ConsumerStatefulWidget {
  final String eventId;
  const DetailPlanningScreen({super.key, required this.eventId});

  @override
  ConsumerState<DetailPlanningScreen> createState() => _DetailPlanningScreenState();
}

class _DetailPlanningScreenState extends ConsumerState<DetailPlanningScreen> {
  static const _darkNavy = ProC.encre;
  static const _bg = ProC.page;
  static const _blue = ProC.encre;

  final _repo = CalendarRepository();
  CalendarEvent? _event;
  // Compagnons de la page Équipe choisis pour l'événement (T-54).
  List<CalendarEventWorker> _compagnons = const [];
  bool _isLoading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _isLoading = true);
    try {
      final event = await _repo.fetchEventById(widget.eventId);
      var compagnons = const <CalendarEventWorker>[];
      try {
        compagnons = await ref.read(compagnonsEvenementProvider).duEvenement(widget.eventId);
      } catch (_) {}
      if (mounted) setState(() { _event = event; _compagnons = compagnons; _isLoading = false; });
    } catch (_) {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  // Ajouter des compagnons = modifier l'événement : le formulaire a son
  // propre choix des compagnons (T-53 ; l'ancien parcours Projets › Ouvriers
  // › Planning est retiré).
  Future<void> _openTeamAssignment(CalendarEvent event) async {
    await context.push('/calendrier/new-event', extra: event);
    _load();
  }


  Color get _statusColor {
    switch (_event?.status) {
      case 'Terminé': return ProC.encre;
      case 'Annulé': return ProC.alerte;
      case 'En attente': return ProC.gris;
      default: return _blue;
    }
  }

  String _formatDate(DateTime? d) {
    if (d == null) return '—';
    const months = ['', 'Jan', 'Fév', 'Mar', 'Avr', 'Mai', 'Jun',
        'Jul', 'Aoû', 'Sep', 'Oct', 'Nov', 'Déc'];
    return '${d.day} ${months[d.month]}. ${d.year}';
  }

  // ─── BUILD ──────────────────────────────────────────

  @override
  Widget build(BuildContext context) {
    if (_isLoading) {
      return const Scaffold(
        backgroundColor: _bg,
        body: Center(child: CircularProgressIndicator(color: _blue)),
      );
    }
    if (_event == null) {
      return Scaffold(
        backgroundColor: _bg,
        appBar: const ProEnTete(titre: "Détail de l'événement"),
        body: Center(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(Icons.error_outline, size: 48, color: ProC.gris),
              const SizedBox(height: 12),
              const Text('Événement introuvable'),
              const SizedBox(height: 16),
              ElevatedButton(
                onPressed: () => context.pop(),
                child: const Text('Retour'),
              ),
            ],
          ),
        ),
      );
    }

    final event = _event!;
    return Scaffold(
      backgroundColor: _bg,
      appBar: ProEnTete(
        titre: "Détail de l'événement",
        sousTitre: event.title,
        actions: [
          IconButton(
            tooltip: 'Modifier',
            icon: const Icon(Icons.edit_outlined, color: ProC.encre),
            onPressed: () async {
              await context.push('/calendrier/new-event', extra: _event);
              _load(); // refresh after returning from edit
            },
          ),
        ],
      ),
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(20, 0, 20, 40),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const SizedBox(height: 16),

              // Status badge
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 5),
                decoration: BoxDecoration(
                  color: _statusColor.withValues(alpha: 0.12),
                  borderRadius: BorderRadius.circular(2),
                ),
                child: Text(
                  event.status,
                  style: TextStyle(
                    fontSize: 13,
                    fontWeight: FontWeight.w700,
                    color: _statusColor,
                  ),
                ),
              ),
              const SizedBox(height: 10),

              // Title
              Text(
                event.title,
                style: const TextStyle(
                  fontSize: 24,
                  fontWeight: FontWeight.w800,
                  color: _darkNavy,
                ),
              ),
              const SizedBox(height: 20),

              // Progress card
              _buildProgressCard(event),
              const SizedBox(height: 20),

              // Quick actions
              _buildQuickActions(event),
              const SizedBox(height: 24),

              // General info
              _sectionTitle('Informations Générales'),
              const SizedBox(height: 12),
              _buildInfoCard(event),
              const SizedBox(height: 24),

              // Tasks
              if (event.tasks.isNotEmpty) ...[
                Row(
                  children: [
                    const Expanded(
                      child: Text(
                        'Taches en Cours',
                        style: TextStyle(
                          fontSize: 17,
                          fontWeight: FontWeight.w700,
                          color: _darkNavy,
                        ),
                      ),
                    ),
                    GestureDetector(
                      onTap: () {},
                      child: const Text(
                        'Voir tout',
                        style: TextStyle(
                          fontSize: 13,
                          fontWeight: FontWeight.w600,
                          color: _blue,
                          decoration: TextDecoration.underline,
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 12),
                ...event.tasks.map((t) => _buildTaskCard(t)),
                const SizedBox(height: 24),
              ],

              // Compagnons de la page Équipe (T-54), toujours visibles : le
              // bouton « Ajouter » est dans cette rangée.
              _sectionTitle('Compagnons'),
              const SizedBox(height: 14),
              _buildTeamRow(event),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildProgressCard(CalendarEvent event) {
    return Container(
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        color: Theme.of(context).colorScheme.surface,
        borderRadius: BorderRadius.circular(2),
        
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Text(
            'Avancement Global',
            style: TextStyle(fontSize: 13, color: ProC.gris),
          ),
          const SizedBox(height: 6),
          Row(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Text(
                '${event.progress}%',
                style: const TextStyle(
                  fontSize: 36,
                  fontWeight: FontWeight.w800,
                  color: _darkNavy,
                ),
              ),
              const Spacer(),
              if (event.daysRemaining != null)
                Text(
                  '${event.daysRemaining} jours restants',
                  style: const TextStyle(
                    fontSize: 13,
                    color: ProC.gris,
                  ),
                ),
            ],
          ),
          const SizedBox(height: 12),
          ClipRRect(
            borderRadius: BorderRadius.circular(2),
            child: LinearProgressIndicator(
              value: event.progress / 100,
              minHeight: 8,
              backgroundColor: ProC.trait,
              valueColor: const AlwaysStoppedAnimation<Color>(_darkNavy),
            ),
          ),
          const SizedBox(height: 20),
          // Mini actions row
          Row(
            children: [
              _progressAction(Icons.calendar_month_outlined, 'Planning'),
              const SizedBox(width: 16),
              _progressAction(Icons.description_outlined, 'Devis lié'),
            ],
          ),
        ],
      ),
    );
  }

  Widget _progressAction(IconData icon, String label) {
    return Expanded(
      child: Container(
        padding: const EdgeInsets.symmetric(vertical: 14),
        decoration: BoxDecoration(
          color: const Color(0xFFF7F8FA),
          borderRadius: BorderRadius.circular(2),
        ),
        child: Column(
          children: [
            Icon(icon, size: 24, color: _darkNavy),
            const SizedBox(height: 6),
            Text(label,
                style: const TextStyle(
                    fontSize: 13,
                    fontWeight: FontWeight.w600,
                    color: _darkNavy)),
          ],
        ),
      ),
    );
  }

  Widget _buildQuickActions(CalendarEvent event) {
    return Row(
      children: [
        _actionChip(Icons.check_circle_outline, 'Terminer', ProC.encre, () async {
          await _repo.updateEvent(event.id, {'status': 'Terminé'});
          _load();
        }),
        const SizedBox(width: 10),
        _actionChip(Icons.cancel_outlined, 'Annuler', ProC.alerte, () async {
          await _repo.updateEvent(event.id, {'status': 'Annulé'});
          _load();
        }),
      ],
    );
  }

  Widget _actionChip(IconData icon, String label, Color color, VoidCallback onTap) {
    return Expanded(
      child: GestureDetector(
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.symmetric(vertical: 12),
          decoration: BoxDecoration(
            color: color.withValues(alpha: 0.1),
            borderRadius: BorderRadius.circular(2),
            border: Border.all(color: color.withValues(alpha: 0.3)),
          ),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Icon(icon, color: color, size: 18),
              const SizedBox(width: 6),
              Text(label,
                  style: TextStyle(
                      fontSize: 13, fontWeight: FontWeight.w700, color: color)),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildInfoCard(CalendarEvent event) {
    return Container(
      decoration: BoxDecoration(
        color: Theme.of(context).colorScheme.surface,
        borderRadius: BorderRadius.circular(2),
        
      ),
      child: Column(
        children: [
          _infoRow(
            Icons.person_outline,
            'Client',
            event.clientName ?? '—',
            subtitle: null,
          ),
          _divider(),
          _infoRow(
            Icons.location_on_outlined,
            'Adresse',
            event.address ?? '—',
            subtitle: null,
          ),
          _divider(),
          _infoRowDates(event),
        ],
      ),
    );
  }

  Widget _infoRow(IconData icon, String label, String value, {String? subtitle}) {
    return Padding(
      padding: const EdgeInsets.all(16),
      child: Row(
        children: [
          Container(
            width: 40, height: 40,
            decoration: const BoxDecoration(
              color: Color(0xFFF7F8FA),
              shape: BoxShape.circle,
            ),
            child: Icon(icon, size: 20, color: _darkNavy),
          ),
          const SizedBox(width: 14),
          Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(label,
                  style: const TextStyle(
                      fontSize: 12, color: ProC.gris)),
              const SizedBox(height: 2),
              Text(value,
                  style: const TextStyle(
                      fontSize: 15,
                      fontWeight: FontWeight.w700,
                      color: _darkNavy)),
              if (subtitle != null)
                Text(subtitle,
                    style: const TextStyle(
                        fontSize: 13, color: ProC.gris)),
            ],
          ),
        ],
      ),
    );
  }

  Widget _infoRowDates(CalendarEvent event) {
    return Padding(
      padding: const EdgeInsets.all(16),
      child: Row(
        children: [
          Container(
            width: 40, height: 40,
            decoration: const BoxDecoration(
              color: Color(0xFFF7F8FA),
              shape: BoxShape.circle,
            ),
            child: const Icon(Icons.calendar_month_outlined,
                size: 20, color: _darkNavy),
          ),
          const SizedBox(width: 14),
          Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text('Dates',
                  style: TextStyle(fontSize: 12, color: ProC.gris)),
              const SizedBox(height: 2),
              Row(
                children: [
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Text('Début',
                          style: TextStyle(
                              fontSize: 11, color: ProC.gris)),
                      Text(_formatDate(event.startAt),
                          style: const TextStyle(
                              fontSize: 14,
                              fontWeight: FontWeight.w700,
                              color: _darkNavy)),
                    ],
                  ),
                  const SizedBox(width: 32),
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Text('Fin Prévue',
                          style: TextStyle(
                              fontSize: 11, color: ProC.gris)),
                      Text(_formatDate(event.endAt),
                          style: const TextStyle(
                              fontSize: 14,
                              fontWeight: FontWeight.w700,
                              color: _darkNavy)),
                    ],
                  ),
                ],
              ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _buildTaskCard(CalendarEventTask task) {
    final isTermine = task.status == 'Terminé';
    final isEnCours = task.status == 'En cours';
    final statusColor = isTermine
        ? ProC.encre
        : isEnCours
            ? _blue
            : ProC.gris;
    final statusLabel = isTermine
        ? 'En cours'  // shown as "En cours" per design (progress % text)
        : 'Attente';

    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: Theme.of(context).colorScheme.surface,
        borderRadius: BorderRadius.circular(2),
        
      ),
      child: Row(
        children: [
          // Checkbox circle
          Container(
            width: 36, height: 36,
            decoration: BoxDecoration(
              color: isTermine
                  ? _darkNavy
                  : const Color(0xFFF7F8FA),
              shape: BoxShape.circle,
              border: Border.all(
                color: isTermine ? _darkNavy : ProC.trait,
              ),
            ),
            child: isTermine
                ? Icon(Icons.check, color: Theme.of(context).colorScheme.surface, size: 18)
                : null,
          ),
          const SizedBox(width: 14),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  task.title,
                  style: const TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.w700,
                    color: _darkNavy,
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  isTermine
                      ? 'Terminé à ${task.progress}%'
                      : 'Pas encore démarré',
                  style: const TextStyle(
                      fontSize: 12, color: ProC.gris),
                ),
              ],
            ),
          ),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
            decoration: BoxDecoration(
              color: statusColor.withValues(alpha: 0.12),
              borderRadius: BorderRadius.circular(2),
            ),
            child: Text(
              isTermine ? 'En cours' : statusLabel,
              style: TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w600,
                color: statusColor,
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildTeamRow(CalendarEvent event) {
    return Wrap(
      spacing: 16,
      runSpacing: 16,
      children: [
        // Anciens événements : la liste d'avant, s'ils n'ont qu'elle.
        ...(_compagnons.isNotEmpty ? _compagnons : event.workers).map((w) => _workerChip(w)),
        // Add button
        GestureDetector(
          onTap: () => _openTeamAssignment(event),
          child: Column(
            children: [
              Container(
                width: 56, height: 56,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  border: Border.all(
                    color: ProC.gris,
                    width: 1.5,
                  ),
                ),
                child: const Icon(Icons.add, color: ProC.gris),
              ),
              const SizedBox(height: 6),
              const Text('Ajouter',
                  style: TextStyle(fontSize: 11, color: ProC.gris)),
            ],
          ),
        ),
      ],
    );
  }

  Widget _workerChip(CalendarEventWorker w) {
    return Column(
      children: [
        Stack(
          children: [
            Container(
              width: 56, height: 56,
              decoration: BoxDecoration(
                color: ProC.trait,
                shape: BoxShape.circle,
                border: w.isChef
                    ? Border.all(color: _darkNavy, width: 2.5)
                    : null,
                image: w.profilePictureUrl != null
                    ? DecorationImage(
                        image: NetworkImage(w.profilePictureUrl!),
                        fit: BoxFit.cover,
                      )
                    : null,
              ),
              child: w.profilePictureUrl == null
                  ? Icon(Icons.person, size: 30, color: ProC.trait)
                  : null,
            ),
          ],
        ),
        const SizedBox(height: 6),
        Text(
          w.isChef
              ? '${w.firstName ?? ''} (Chef)'
              : (w.firstName ?? ''),
          style: const TextStyle(fontSize: 11, color: _darkNavy),
          textAlign: TextAlign.center,
        ),
      ],
    );
  }

  Widget _sectionTitle(String text) {
    return Text(
      text,
      style: const TextStyle(
        fontSize: 17,
        fontWeight: FontWeight.w700,
        color: _darkNavy,
      ),
    );
  }

  Widget _divider() {
    return const Divider(
      height: 1,
      thickness: 1,
      indent: 16,
      endIndent: 16,
      color: ProC.doux,
    );
  }
}
