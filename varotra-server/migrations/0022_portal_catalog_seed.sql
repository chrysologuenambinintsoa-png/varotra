INSERT INTO portal_site_settings (key, value)
VALUES
    ('supportEmail', '"contact@varotra.site"'::jsonb),
    ('phone', '"+261 33 40 161 36"'::jsonb),
    ('whatsappUrl', '"https://wa.me/261334016136"'::jsonb),
    ('facebookUrl', '"https://www.facebook.com/varotrapos/"'::jsonb),
    ('address', '"Antananarivo, Madagascar"'::jsonb),
    ('companyLegalName', '"Varotra Software"'::jsonb),
    ('nif', '"En cours d’enregistrement"'::jsonb),
    ('stat', '"En cours d’enregistrement"'::jsonb),
    ('brevoConfigured', 'false'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO portal_faq (
    id, question_fr, answer_fr, question_en, answer_en,
    question_mg, answer_mg, category, sort_order
) VALUES
    ('10000000-0000-0000-0000-000000000001',
     'Comment activer ma licence Varotra après approbation ?',
     'Après validation administrative de votre demande et du paiement, récupérez la clé dans votre espace client et saisissez-la dans la rubrique Licence de Varotra.',
     'How do I activate my Varotra license after approval?',
     'After your request and payment are approved, retrieve the key in your client portal and enter it in the License section of Varotra.',
     'Ahoana ny fampiasana ny fahazoan-dalana Varotra rehefa ankatoavina ?',
     'Rehefa ankatoavina ny fangatahana sy ny fandoavam-bola dia alao ao amin’ny kaontinao ny lakile ary ampidirina ao amin’ny Varotra.',
     'Licences', 10),
    ('10000000-0000-0000-0000-000000000002',
     'Puis-je utiliser Varotra hors ligne ?',
     'Oui. Les opérations peuvent être effectuées hors ligne puis synchronisées lorsque la connexion est disponible.',
     'Can I use Varotra offline?',
     'Yes. Operations can be performed offline and synchronized when connectivity is available.',
     'Afaka mampiasa Varotra tsy misy internet ve ?',
     'Eny. Ny asa dia azo atao tsy misy aterineto ary ampitambatra rehefa misy fifandraisana.',
     'Utilisation', 20)
ON CONFLICT (id) DO NOTHING;
