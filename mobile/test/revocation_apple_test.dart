import 'package:flutter_test/flutter_test.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import 'package:koji/features/account/revocation_apple.dart';

// Suppression du compte : faut-il révoquer « Se connecter avec Apple » ?
User _user(Map<String, dynamic> app, {List<UserIdentity>? identities}) => User(
      id: 'u1',
      appMetadata: app,
      userMetadata: const {},
      aud: 'authenticated',
      createdAt: '2026-11-30T10:00:00Z',
      identities: identities,
    );

void main() {
  test('compte ouvert avec Apple, par le fournisseur principal ou la liste', () {
    expect(compteOuvertAvecApple(_user({'provider': 'apple'})), isTrue);
    expect(compteOuvertAvecApple(_user({'provider': 'email', 'providers': ['email', 'apple']})), isTrue);
  });

  test('e-mail ou Google : rien à révoquer chez Apple', () {
    expect(compteOuvertAvecApple(_user({'provider': 'email'})), isFalse);
    expect(compteOuvertAvecApple(_user({'provider': 'google', 'providers': ['google']})), isFalse);
    expect(compteOuvertAvecApple(null), isFalse);
  });
}
