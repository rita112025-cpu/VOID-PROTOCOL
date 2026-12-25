import { describe, expect, it } from 'vitest';
import { startRun } from '../src/core/GameEngine';
import { SPEC_SEEDS } from './fixtures/seeds';

/**
 * Phase 5 step 0a: a fingerprint of the standard-difficulty opening for seeds
 * "1".."100", taken from the unchanged Phase 4 code (b437e6c) before any Phase 5
 * change. Later steps (`applyRunSetup`, the run envelope) must not change a
 * standard run's opening; if one of these hashes changes, the opening changed.
 *
 * The state is serialised with object keys sorted, so the hash depends on the
 * content only, not on the order fields are created in. Uses Web Crypto and
 * TextEncoder, like tests/Fixtures.test.ts.
 *
 * Do NOT regenerate these values to make a failing test pass.
 */
const START_RUN_SHA256: Readonly<Record<string, string>> = {
  '1': 'c862c46383ef9f2f0d228b8017eb185afd75db083733d441505071907bdfc514',
  '2': 'b88d4fb94580c6fc8cf8a216bab6e172ab570e413ef9c8ee747f75e106bf8aa8',
  '3': 'ce42352a3f2db566a0d355c6895381efb683bdf19ac8bda46b93d2898885e6d7',
  '4': 'b1fdadb411f0d8c607c2f54fea5b159950cd3550902d1f53ebe9a3e48056612e',
  '5': '7d00dec8ed8b6afda2849b5f9fba87e08f4b05516eafb50988aa59291018eb8b',
  '6': 'a8df10e015050c62d6df00ae7e3b6c2a87973adbe023fa9c90a058ec698e99f7',
  '7': '099cf105fc4e69aa480d550dd968684f0fe1267d805a6eacdaf74e4da1cb2a2b',
  '8': '0229ac763e6bb5aa23efe545b3f146b535cc2d6b49d5cadf960f07bcbd7afa8e',
  '9': '8045352a46f7c40b4c8bd47e159789925d219b638b68667be266a9c8009b92b4',
  '10': '77597966306ab76e4d8753b1811de1658ba15db2828b06115ec86b93a857ccda',
  '11': '478a5b538be43a98f1c041435f7589d1fecc4ec88ecfcf4ee97e74051b2a12d3',
  '12': '2984306670322afaa1709061ca93efbe2c0ffa81b4c37cbbda8f4d1a9f0cdc56',
  '13': '86f0dfd4ba5f6d6bf51ec40b9d5426ca41e3a8f3857a7ebb40e759763271175a',
  '14': '41beab6ee70b2c8c3597d9b6f93d78b30ffb40b64105c92bf06ec5e90b39864a',
  '15': '06f4f86ba7ec4e6debfeb1d5c19239969fb00d5ab1401ca6685a7b1b226b7967',
  '16': '73210feb0fcbee86d2874e119b277338c6adadce162244dc4571ee0251755537',
  '17': '7b7675b56a5348540c37b5a06a33a3e9a217a7720abaf8017fb46018f3dc86b0',
  '18': '8a13361e6e5a3642efbadc71fc959fe319c3c7c1fd130c673fd12a91f02ab946',
  '19': 'e3da1e3439d26592a94ee1fac51f3c4660e3fba23efb8e77775b816365e83517',
  '20': 'a0947a947086c45886219abeffa7617fef0019ecb850fc29f57c8ab38af81dfb',
  '21': '500fe271057a68d949f7f1b3579e82108b887a1087242358554bdabf0722a72f',
  '22': '2e35f2b1d73448f306c23d4cafeede31a43ca9cd476c58aedca8940e527e9e6f',
  '23': 'c1907dc51fc9f7b297da1ae9bb82136cf861ecbe6486810b31659c7ab43096c3',
  '24': '46dd1616ac19b9f59ae465f0f73d506339642bf490b33c695617847305191ef3',
  '25': '4a21c993d3c2d9a62768d98fc99fa13e88e50a2004f5c3ae1eb40e4d93480cab',
  '26': 'f2c1a93763174340f7ab28b25b453e2df5f17393f4f531f2489f27e4544f412d',
  '27': 'a593ecba1dceb7c734fa079fe362bf5a431764d2657a9d55f3fa7ff7e8813e4c',
  '28': 'c986d9bc3ce1189be2609d515e9b4e0a811e1db329bac7b007e3e48807a60522',
  '29': '2d2f503bd04fa4453796553f389b84bda945292ab64c9a06b2492f3d14c7f3a6',
  '30': '6343e0eab91ea4cec5f9c2fc8e3d9c48edd03dbfccb652136567bab1311fb315',
  '31': '0e7700a5bbeb95ff9a87ac889a6c35f65f4b4f970287e3e2b671897f9a80f9cf',
  '32': '5d967ad0467a1ddff573e843e6b8024ce7dcaa6c9c7096d9dfe84e35ec91b0bb',
  '33': '0f4c2d88e84e423610d8d20143727f8f386087f2cb0e518e6c9c6e1492328e17',
  '34': 'f447134a197c5155da35cb85d3dc73665ea85529e4add07d5e5f625f5f10e3e1',
  '35': 'fa9a9378f0e21a1700618716311139cf246638c67fe7377e3d6eece364541230',
  '36': 'ace5e4dd0ad731ff3d0eba37e0e362146ac31ab09baef75d22c4768b25ec611c',
  '37': '75843934575e7ea4ebed74264da71545e1b5d4178ffc57e23fd6e0d43ccde1d2',
  '38': 'ef93b9305292c4f688dec24bbd551ad118b7008b6a2e33f71bb95e7d7fb16d27',
  '39': 'f59173d2dbe2b22408c96fa49c0026e5295ba746719359465050d03383c275dc',
  '40': 'db4ddd77bd2e4b72271553a9e235242dfcc499c5252c748f1dff18696be7ef46',
  '41': '46c3266a8ac2e03527bb1870ee07aea8499808c1ec76302fbcb3e4e138009746',
  '42': '5fc2d1e77eba7cfa39d8c2294e9f06c359446896bf7d7e368a444d61ab9825e2',
  '43': '7114adf704b1635468cbf971f8b2bc32bec552da544c3700a2abcb346393be51',
  '44': '489d6fce9daf87b79b97efbfea61f1d0a5d64b3fe640c1b9938045786c3fd6c7',
  '45': 'c10c6567a473aef8467a83ffca1a1cc5272e9752639199a2555f31d8ef9ebc70',
  '46': '6df00d8fc04b48ea7d69f7797169e94ac92a780184e61946c6b3339c61e67cc0',
  '47': '641f65b50cb50a2747b70ba4b39b79194ab94c5d49e7608964e56a9ad6716d14',
  '48': '35cf5e4f019493adebbd95568ea30a7d60d9c5484bcd033a09f691b063fab759',
  '49': 'da8527f4cb9442b4834d0db7c6892098fafb57724257bcfc945a137753d9df06',
  '50': 'a167c9a533346a1154aa91415df89c58709c15d9909745a33c6f83cd4d4a6ab0',
  '51': '8c367dcedadb22f97c5f62dd23cfefeb0bc7499e72f3f42fa580f2a7318f1393',
  '52': '04580cdf8c769971bc216ccf20b4a77d46d64ecbfcd4084bf6cca5d2bccabd92',
  '53': '9187054bade22de9c0c7f7bc8f8237791a5ffc315fef3bdaca839bf2e84e7da5',
  '54': 'a11a4d02d94b86c5d8db9ce359197a69924e41ad22d42c14434ec84ad992e47e',
  '55': '423ac00595672bcc60a594250bc93158ec236fc40306f3d2b797a6769f62310e',
  '56': 'c5ad1e0117489d1d39e72a1ead2f586280888606ae50404fa626f14aa22edd0d',
  '57': '0a887d21caf2fc2b7d7c1e0d6f8d1ae8ccc54b4da4639bf7b9f60dcd42bdd271',
  '58': '71409aa8085eb3fcfd04c515bd6334f5e91a54428ee7a03f0ba0827fe68c4a63',
  '59': 'c5f8ca02938175e7ac0c1171c67370f113a70af1da995b4dd7e66c04e6dcbbeb',
  '60': '2ccca116d793b352824427cadb02fa21a0362409769a478f71fb39a4001e6295',
  '61': 'b71e2b9d7ebd722e37d46c64f67f8115b70cde74db679d0275f5b15324bdb771',
  '62': '516efab9a012e180c73c54aa0bdff0b14d5fa919478b21854b26b1a1ab2c5039',
  '63': '03342ca84a3475569644ababb6c579bb052638b7dde538469cbafa77f15ac6c8',
  '64': 'fccd499a24b7bdd74ff1390298103721b8c5e87f85ce11750b5bd03b8289bd70',
  '65': '7b03489153051534636eb81bf75103a946012042ab61d22c2aa932a5dbb63cd2',
  '66': 'b0fde9eb3f7f813a1d2b855f9dfd12df7926849abc02bcae306d1a60e9cd7817',
  '67': '9abe5baadae24de94b407c21c42a73400d88276116e40530cb0a3ee6baf3f5cf',
  '68': 'e62430142130fde9200b79afc4b2092b9ab6df1aa06c5188c1cdc5594df671ce',
  '69': 'dd79c17066bb36d0bae72a10b9bd6eea56d2f153031f897bd3bfbd63843704f0',
  '70': '4476e471f29915ceac15eb9e4a5c40eced79104675b82e130b05e564d7853c36',
  '71': '8d10434d215bca44d4dd9367974d3f31709c5888b09730039588dd21db33e72b',
  '72': '807eaa3457c9e9bf8ff2aeff2ee96ff59a638be93664fd6f8587420032667941',
  '73': 'e18e7a9eaf7e8c1a27afdbdd11334a380c4648867ba2c72e7f9e7c3e13a55dca',
  '74': 'c952dfdf24be9854c65ebcf9890f90119604d282d8541d24e0334e09d1b8c641',
  '75': 'd5bfd932409420b788d0e282437ba02af1785c531ef175f0f583e6ec530f1c1e',
  '76': '5e0e15dc22f9ea000efb2555639097ea9666d620a613ed14794f6ba26b253b47',
  '77': '43847340a0bd3fc72d58eedbbdb16f03fd2b146823323db06d3c21253b5bc250',
  '78': '53a7cce2b6ba6e55f283ea4edb248b14ee8edadc6e5f5edf1ed70d5f511c7570',
  '79': 'c75e6e70936a9085a9806ea96adefe2b57e43fd47f90875244296556fabeb39c',
  '80': '6cbc002627d9f01bdd781d2e2768fa15a5b604347ebc1915816bd4996cfc5400',
  '81': 'd7a3443ec4160953a32c88ba82ad923fd5567391d4f8e584df4678ec669c543f',
  '82': '5bc65cd7e4c026d7d452f81f7bb226dcef814775606cb8f18a7313f97384f2cb',
  '83': 'cc77c89d1741e8f4c1fd838854c9f8524fc0e5a704dbfa45ed15fdb3daf9a9f7',
  '84': '42877b58137d4554be5173912bca9b391745b11f5c3d71f95a6bc00f4ecaab4f',
  '85': '3743f23ad353bdb47dfcf9362db7b8b08fe4b8bfb6b18ea226150fe296207bcd',
  '86': 'c046b0a0ba9034a9e1c08375b1697fdcf65d8371511cbb772645048eac0e7106',
  '87': 'ed67681db700ce3c2c25354711e1dde17ed5833de89ca9e77f86e674166cd17c',
  '88': 'f1c2fa8814f591f522a71a87d74fd965ae0c5a7db52574895002448f994981fd',
  '89': 'dcd4a906b47dfcc368a32a6f49e2c2f3bdac42c5c0dc4115a9baf533a63f9021',
  '90': '6010326f0f566d28fcd251ec350e489419ff2b880fb35edc89322edc4c3bb59c',
  '91': '7b24056d7dc6b40abc247f2dc120b18e7f6bdaccb641893d9d6e283e9fd754b3',
  '92': '5d85fd894993509fe176f5e8f688479328afe8e9cbfe14eb8bd0b009e03cbbb9',
  '93': '2a24bcaba3482e88b33bec8fbd372ba50de4a463cdbd8e811f2e1d8aa7a4f31e',
  '94': 'e3dcabd8c4612a296ae7fcdb824d1d2d83f60f0279b7b1062a14a39c6f5572f4',
  '95': '3f7f7342e5723c57b52e7abbebb3c2f12bebb0d2323956bb973706787848fafa',
  '96': '8d573876d98c29009a55dd4c042270952cbc7d60f0c5eb8fc93234b1436479d0',
  '97': '9f8185bf719ce29a237f2e8ff6613c5c4e8dfac024980d93330395b7fa8c9239',
  '98': '7e68073edce2941fa41f037610ed2cdaaf1739185c5518f3cccb0069bd508b95',
  '99': '46478bf9e8da1f132aa68b228cb9d531fd14e220e0dbee16ca7cda166dfb2cde',
  '100': '1de196e299cb07890b33c4f74e4a1e83ef4a08c0ed43f01b2cf78fe7b751de06',
};

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const record = value as Record<string, unknown>;
  const entries = Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`);
  return `{${entries.join(',')}}`;
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

describe('startRun opening fingerprints (standard difficulty, seeds 1-100)', () => {
  it('covers exactly the 100 shared spec seeds, each with a distinct hash', () => {
    expect(Object.keys(START_RUN_SHA256).sort()).toEqual([...SPEC_SEEDS].sort());
    expect(new Set(Object.values(START_RUN_SHA256)).size).toBe(SPEC_SEEDS.length);
  });

  it.each(SPEC_SEEDS)('seed %s opens with the recorded state', async (seed) => {
    expect(await sha256Hex(canonicalJson(startRun(seed)))).toBe(START_RUN_SHA256[seed]);
  });

  it('is repeatable: the same seed gives the same hash twice', async () => {
    for (const seed of ['1', '36', '100']) {
      expect(await sha256Hex(canonicalJson(startRun(seed)))).toBe(await sha256Hex(canonicalJson(startRun(seed))));
    }
  });

  it('does not depend on key order', () => {
    expect(canonicalJson({ b: 1, a: { d: [2, { z: 1, y: 2 }], c: null } })).toBe(canonicalJson({ a: { c: null, d: [2, { y: 2, z: 1 }] }, b: 1 }));
  });
});
