import type { FaqItem, PlanConfig, SiteSettings, SoftwareRelease } from '../types/varotra';
import heroPos from '../assets/images/varotra_hero_pos_1797852413999.jpg';
import mobileAndroid from '../assets/images/varotra_mobile_android_1797852415907.jpg';
import multistoreOps from '../assets/images/varotra_multistore_ops_1797852416012.jpg';

export const ADMIN_BOOTSTRAP_EMAIL = 'contact@varotra.site';

export const MEDIA_ASSETS = {
  heroPos,
  multistoreOps,
  mobileAndroid,
};

export const DEFAULT_PLANS: PlanConfig[] = [
  {
    id: 'solo',
    code: 'SOLO',
    name: 'SOLO',
    priceAr: 150000,
    billingPeriod: 'an',
    maxDevices: 1,
    maxStores: 1,
    isPopular: false,
    active: true,
    order: 1,
    descriptionFr: 'Pour les boutiques indépendantes et points de vente uniques souhaitant fiabiliser caisse et stocks.',
    descriptionMg: 'Ho an’ny fivarotana tokana maniry hifehy ny kaesy sy ny tahiry entana amim-pahamarinana.',
    descriptionEn: 'For independent shops and single points of sale needing reliable checkout and stock control.',
  },
  {
    id: 'commerce',
    code: 'COMMERCE',
    name: 'COMMERCE',
    priceAr: 250000,
    billingPeriod: 'an',
    maxDevices: 3,
    maxStores: 3,
    isPopular: true,
    active: true,
    order: 2,
    descriptionFr: 'Pour les commerces en croissance pilotant plusieurs caisses et jusqu’à trois magasins synchronisés.',
    descriptionMg: 'Ho an’ny varotra mitombo mitantana kaesy maromaro sy magazay hatramin’ny telo mifandray.',
    descriptionEn: 'For growing retailers managing multiple registers and up to three synced stores.',
  },
  {
    id: 'pro',
    code: 'PRO',
    name: 'PRO / MULTIPOST',
    priceAr: 450000,
    billingPeriod: 'an',
    maxDevices: 6,
    maxStores: 6,
    isPopular: false,
    active: true,
    order: 3,
    descriptionFr: 'Pour les enseignes structurées et réseaux multi-établissements exigeant un contrôle centralisé complet.',
    descriptionMg: 'Ho an’ny orinasa lehibe sy tambajotra magazay maro mila fanaraha-maso foibe feno.',
    descriptionEn: 'For structured retail networks requiring centralized control across six stores and devices.',
  },
];

export const DEFAULT_RELEASES: SoftwareRelease[] = [
  {
    id: 'windows-latest',
    platform: 'windows',
    version: '2.4.0',
    fileName: 'Varotra-Setup-2.4.0-x64.exe',
    fileSize: '86.4 Mo',
    releaseDate: '2026-11-18',
    downloadUrl: 'https://varotra.site/downloads/Varotra-Setup-2.4.0-x64.exe',
    sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    notesFr: 'Synchronisation cloud multi-magasins accélérée, contrôle serveur des licences, impression ticket thermique 58/80mm et export comptable consolidé.',
    notesMg: 'Fampifandraisana cloud haingana kokoa, fanamarinana fahazoan-dalana avy amin’ny mpizara, fanontana rosia 58/80mm ary tatitra kaonty mitambatra.',
    notesEn: 'Faster multi-store cloud sync, server-side license verification, 58/80mm thermal receipt printing, and consolidated accounting export.',
    isLatest: true,
    active: true,
  },
  {
    id: 'android-latest',
    platform: 'android',
    version: '2.4.0',
    fileName: 'Varotra-Mobile-2.4.0.apk',
    fileSize: '42.8 Mo',
    releaseDate: '2026-11-18',
    downloadUrl: 'https://varotra.site/downloads/Varotra-Mobile-2.4.0.apk',
    sha256: '8f434346648f6b96df89dda901c5176b10a6d83961dd3c1ac88b59b2dc327aa4',
    notesFr: 'Caisse mobile hors ligne avec reprise de synchronisation automatique, scan code-barres par caméra et support tablettes Android 9+.',
    notesMg: 'Kaesy finday tsy mila tambajotra mandefa angona ho azy, fitarafana kaody-bara amin’ny fakantsary ary mety amin’ny takelaka Android 9+.',
    notesEn: 'Offline-capable mobile register with automatic sync recovery, camera barcode scanning, and Android 9+ tablet support.',
    isLatest: true,
    active: true,
  },
];

export const DEFAULT_FAQS: FaqItem[] = [
  {
    id: 'faq-license-activation',
    category: 'Licences',
    questionFr: 'Comment activer ma licence Varotra après approbation ?',
    answerFr: 'Après validation administrative de votre demande et du paiement, ouvrez votre espace client et récupérez la clé délivrée pour cette demande. Dans Varotra, saisissez-la dans la rubrique Licence des paramètres de l’application. Gardez cette clé confidentielle et utilisez-la uniquement sur les appareils autorisés par votre offre.',
    questionMg: 'Ahoana ny fampiasana ny fahazoan-dalana Varotra rehefa ankatoavina ?',
    answerMg: 'Rehefa ankatoavina ny fangatahana sy ny fandoavam-bola dia miseho ao amin’ny kaontinao ny lakile tokana. Ampidiro ao amin’ny Varotra Windows na Android izany mba hanamarinan’ny mpizara azy.',
    questionEn: 'How do I activate my Varotra license after approval?',
    answerEn: 'After your request and payment are administratively approved, open your client dashboard and retrieve the key issued for that request. Enter it in the License section of the Varotra app settings. Keep the key confidential and use it only on devices permitted by your plan.',
    order: 1,
    active: true,
  },
  {
    id: 'faq-offline',
    category: 'Technique',
    questionFr: 'Le logiciel fonctionne-t-il sans connexion internet ?',
    answerFr: 'Oui, les opérations prises en charge par l’application peuvent continuer localement pendant une coupure. Les changements en attente sont envoyés lorsque la connexion revient, si le poste est correctement associé au service cloud. Vérifiez l’état de synchronisation dans l’application ; les erreurs ou conflits signalés peuvent nécessiter une vérification.',
    questionMg: 'Mandeha ihany ve ny rindrambaiko rehefa tsy misy internet ?',
    answerMg: 'Eny, afaka mitohy eto an-toerana ny asa tohanan’ny rindranasa rehefa tapaka ny tambajotra. Alefa rehefa miverina ny fifandraisana ireo fanovana miandry, raha efa mifandray tsara amin’ny cloud ilay fitaovana. Jereo ny toetry ny fampifandraisana; mety mila fanamarinana ny hadisoana na fifanolanana.',
    questionEn: 'Does Varotra work without an internet connection?',
    answerEn: 'Yes, operations supported by the app can continue locally during an outage. Pending changes are sent when connectivity returns if the device is correctly linked to the cloud service. Check the sync status in the app; reported errors or conflicts may need attention.',
    order: 2,
    active: true,
  },
  {
    id: 'faq-device-change',
    category: 'Appareils',
    questionFr: 'Que faire si je remplace un ordinateur ou une tablette ?',
    answerFr: 'Vérifiez d’abord le nombre d’appareils autorisés dans votre offre. Si l’ancien appareil est toujours associé à votre licence ou si vous avez atteint la limite, contactez le support Varotra en précisant l’adresse de votre compte et le numéro de suivi de la licence. N’envoyez jamais votre clé complète dans un message public.',
    questionMg: 'Inona no atao raha manolo solosaina na takelaka ?',
    answerMg: 'Mifandraisa amin’ny mpanohana mba hanafoanana ny fitaovana taloha. Rehefa afaka ny toerana dia afaka mampiasa ny fitaovana vaovao ianao nefa tsy mihoatra ny fetran’ny tolotra.',
    questionEn: 'What if I replace a computer or tablet?',
    answerEn: 'First check the device limit included in your plan. If the old device is still linked to your license or you have reached the limit, contact Varotra support with your account email and license request tracking number. Never share your full key in a public message.',
    order: 3,
    active: true,
  },
  {
    id: 'faq-payment',
    category: 'Facturation',
    questionFr: 'Comment se déroule la validation du paiement ?',
    answerFr: 'Après soumission de votre demande de licence, un numéro de suivi unique vous est attribué. Le paiement (Mobile Money ou virement) est vérifié manuellement par l’administration avant la génération sécurisée de la clé.',
    questionMg: 'Ahoana ny fanamarinana ny fandoavam-bola ?',
    answerMg: 'Rehefa mandefa fangatahana ianao dia mahazo laharana fanaraha-maso tokana. Hamarinin’ny mpitantana ny fandoavam-bola alohan’ny hamoahana ny lakile.',
    questionEn: 'How does payment verification work?',
    answerEn: 'After submitting your license request, you receive a unique tracking number. Our administration verifies your transfer or Mobile Money payment before securely issuing the license key.',
    order: 4,
    active: true,
  },
  {
    id: 'faq-platforms',
    category: 'Logiciel',
    questionFr: 'Sur quels appareils puis-je utiliser Varotra ?',
    answerFr: 'Varotra est proposé pour les ordinateurs Windows et les appareils Android compatibles. Consultez la page Téléchargements pour les versions actuellement disponibles et les prérequis indiqués pour chaque fichier. Le nombre d’appareils activables dépend de votre offre.',
    questionMg: 'Amin’ny fitaovana inona no azo ampiasana an’i Varotra ?',
    answerMg: 'Azo ampiasaina amin’ny solosaina Windows sy fitaovana Android mifanaraka amin’izany i Varotra. Jereo ny pejy Fisintonana hahitana ny kinova misy sy ny fepetra takiana. Miankina amin’ny tolotra ny isan’ny fitaovana azo alefa.',
    questionEn: 'Which devices can I use Varotra on?',
    answerEn: 'Varotra is available for Windows computers and compatible Android devices. Check the Downloads page for current releases and the requirements listed for each file. The number of activatable devices depends on your plan.',
    order: 5,
    active: true,
  },
  {
    id: 'faq-choose-plan',
    category: 'Licences',
    questionFr: 'Comment choisir une offre adaptée à mon commerce ?',
    answerFr: 'Comparez les offres sur la page Tarifs, notamment le nombre d’appareils et d’établissements inclus. Choisissez celle qui correspond à votre organisation, puis envoyez une demande depuis le portail. Les limites applicables sont celles affichées au moment de votre demande.',
    questionMg: 'Ahoana no fisafidianana tolotra mifanaraka amin’ny fivarotako ?',
    answerMg: 'Ampitahao ao amin’ny pejy Vidiny ny isan’ny fitaovana sy toeram-pivarotana tafiditra amin’ny tolotra tsirairay. Safidio izay mifanaraka amin’ny asanao ary alefaso amin’ny vavahady ny fangatahana. Ny fetra ampiharina dia ireo aseho rehefa mangataka.',
    questionEn: 'How do I choose the right plan for my business?',
    answerEn: 'Compare the plans on the Pricing page, especially the included devices and establishments. Choose the option that fits your operation and submit a request through the portal. The limits shown when you request are the ones that apply.',
    order: 6,
    active: true,
  },
  {
    id: 'faq-multiple-stores',
    category: 'Établissements',
    questionFr: 'Puis-je gérer plusieurs établissements avec Varotra ?',
    answerFr: 'La gestion multi-établissements dépend de l’offre choisie. Consultez les quotas indiqués dans les tarifs et rattachez chaque établissement avec ses identifiants propres. Pour confirmer la configuration ou faire évoluer votre licence, contactez l’équipe Varotra avant d’ajouter de nouveaux postes.',
    questionMg: 'Afaka mitantana toeram-pivarotana maromaro amin’ny Varotra ve aho ?',
    answerMg: 'Miankina amin’ny tolotra nofidinao ny fitantanana toeram-pivarotana maromaro. Jereo ny fetra ao amin’ny vidiny ary ampifandraiso amin’ny famantarana manokana ny toeram-pivarotana tsirairay. Mifandraisa amin’ny ekipa Varotra raha hanamarina na hanova ny fikirakirana.',
    questionEn: 'Can I manage more than one store with Varotra?',
    answerEn: 'Multi-establishment management depends on your selected plan. Check the quotas on the Pricing page and link each establishment using its own identifiers. Contact Varotra support to confirm your setup or change your license before adding more devices.',
    order: 7,
    active: true,
  },
  {
    id: 'faq-sync-status',
    category: 'Technique',
    questionFr: 'Comment vérifier que mes données sont synchronisées ?',
    answerFr: 'Consultez l’indicateur de synchronisation dans l’application et vérifiez qu’il ne signale ni éléments en attente, ni échec, ni conflit. Une connexion internet seule ne suffit pas : l’appareil doit aussi être associé au bon établissement et disposer d’un accès valide au service central. En cas d’erreur persistante, transmettez son message au support.',
    questionMg: 'Ahoana no ahafantarana raha tafakatra ny angon-drakitra ?',
    answerMg: 'Jereo ao amin’ny rindranasa ny mari-pamantarana fampifandraisana ary hamafiso fa tsy misy angona miandry, tsy nahomby na misy fifanolanana. Tsy ampy ny internet fotsiny: tsy maintsy mifandray amin’ny toeram-pivarotana marina ilay fitaovana ary mahazo miditra amin’ny mpizara foibe. Raha mitohy ny hadisoana dia alefaso amin’ny mpanohana ny hafatra.',
    questionEn: 'How can I check whether my data has synced?',
    answerEn: 'Check the sync indicator in the app and confirm that it shows no pending items, failures, or conflicts. Internet access alone is not enough: the device must also be linked to the correct establishment and have valid access to the central service. Send the error details to support if the issue persists.',
    order: 8,
    active: true,
  },
  {
    id: 'faq-updates',
    category: 'Logiciel',
    questionFr: 'Où télécharger les mises à jour officielles ?',
    answerFr: 'Utilisez la page Téléchargements du portail Varotra. Elle présente les versions publiées et les informations disponibles pour chaque plateforme. Évitez les fichiers provenant de sites non officiels ; avant une mise à jour, assurez-vous que vos données importantes sont sauvegardées.',
    questionMg: 'Aiza no hisintonana ny fanavaozana ofisialy ?',
    answerMg: 'Ampiasao ny pejy Fisintonana ao amin’ny vavahady Varotra. Aseho eo ny kinova navoaka sy ny vaovao momba ny sehatra tsirairay. Aza misintona rakitra amin’ny tranonkala tsy ofisialy; tehirizo aloha ny angona manan-danja alohan’ny fanavaozana.',
    questionEn: 'Where can I download official updates?',
    answerEn: 'Use the Downloads page on the Varotra portal. It lists published versions and available platform details. Avoid files from unofficial websites, and make sure important data is backed up before updating.',
    order: 9,
    active: true,
  },
  {
    id: 'faq-support',
    category: 'Support',
    questionFr: 'Comment contacter le support Varotra ?',
    answerFr: 'Écrivez à contact@varotra.site ou contactez-nous sur WhatsApp au +261 33 40 161 36 depuis la page Contact. Pour accélérer le traitement, indiquez votre adresse de compte, le numéro de suivi concerné, votre plateforme et le détail du problème. Ne transmettez pas votre mot de passe ni votre clé de licence complète.',
    questionMg: 'Ahoana no hifandraisana amin’ny mpanohana Varotra ?',
    answerMg: 'Manorata amin’ny contact@varotra.site na mifandraisa aminay amin’ny WhatsApp +261 33 40 161 36 ao amin’ny pejy Fifandraisana. Mba hanafainganana ny fikarakarana, lazao ny adiresy mailakao, ny laharana fanaraha-maso, ny fitaovana ampiasainao ary ny olana. Aza mandefa tenimiafina na lakilen’ny fahazoan-dalana feno.',
    questionEn: 'How do I contact Varotra support?',
    answerEn: 'Email contact@varotra.site or message us on WhatsApp at +261 33 40 161 36 from the Contact page. Include your account email, relevant tracking number, platform, and a description of the issue. Never send your password or full license key.',
    order: 10,
    active: true,
  },
];

export const DEFAULT_SITE_SETTINGS: SiteSettings = {
  supportEmail: 'contact@varotra.site',
  phone: '+261 33 40 161 36',
  whatsappUrl: 'https://wa.me/261334016136',
  facebookUrl: 'https://www.facebook.com/varotrapos/',
  address: 'Antananarivo, Madagascar',
  companyLegalName: 'Varotra Software',
  nif: 'En cours d’enregistrement',
  stat: 'En cours d’enregistrement',
  brevoConfigured: false,
};

export function formatAriary(amount: number): string {
  return `${new Intl.NumberFormat('fr-FR').format(Math.round(amount))} Ar`;
}

export function formatDateShort(dateStr?: string, locale = 'fr-FR'): string {
  if (!dateStr) return '—';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString(locale, { day: '2-digit', month: 'short', year: 'numeric' });
}
