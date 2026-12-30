/**
 * The editor's own firmware: Kawai's MP8 2.15 plus all of these changes.
 *
 * Addresses are where the code runs (RUN_BASE in codec.ts). `from` is what Kawai's image must hold
 * there; anything else stops the build. Two patches must not change the same bytes.
 *
 * Count the version text up with every release, so the display tells the releases apart. It is
 * Kawai's version, then "Editor" and our own number, so nobody takes it for a version of Kawai's.
 * (V2.15X, Y and Z were 1 to 3.) It is only for people: the editor goes by FEATURES.
 */
export interface FirmwareEdit {
  at: number
  from: Uint8Array
  to: Uint8Array
}

export interface FirmwarePatch {
  id: string
  title: string
  about: string
  /** Our release ("Editor 7") that first did all of what `about` says. */
  since: number
  edits: FirmwareEdit[]
}

const text = (s: string): Uint8Array => new TextEncoder().encode(s)
const hex = (s: string): Uint8Array =>
  Uint8Array.from(s.match(/[0-9a-f]{2}/g) ?? [], (b) => parseInt(b, 16))

/** Assembled from tools/firmware/asm/pc-requests.s, which explains it. */
const PC_REQUESTS = hex(`
  1781c410aa04e206c0001650c7d0aa04e301d002078197208ff017819f8800e15b84c02d0280c4d1aa10e34ec03d0280
  c501aa10e349c04d0280c381aa10e3449f8c00e15b7805c2c05d0280a810e23fa820e2209f8c00fedb00a830e2199f8c
  00fedc00a840e2149f8c00fee100a850e20f9f8c00fee000a860e20a9f8c00fee360a870e2059f8c00fee600a880e31c
  971ce01aa882e318c06d02809f8c00e1585506c4a800e20ca810e30e9f8c00fcb2d0971cc0a49f8c00fb7e58971ce004
  9f8c00fcb246971c07818d0f9720a8e2e3fbc009c06d0280b4799209a41da8bde3fa028bb47ba41d0280920ba80be2ec
  8b94d050a804e2e88b94a6b4a5f4d04aa804e2e2c0009f8c00e0048616c09f8c00e0007c16c0cf04d039c7d4d037c4d4
  d035c504d033c384d031c114d02fc00aa468c07017000684a418d02704f0a5f014f0e3f907008bb8a878ee01c078c004
  c00db414aa8de5030290b0709204a41da87de3f7d012ac8b0694a419c7f08204d00ca5f8e3f9a80be3e6c004aca4c7f0
  8204d004cf74d002e09fa64a9f8c00fcca56970cc140b204a874e206a8e4e204a8f4e202c0049720c0149720
`)

/** Assembled from tools/firmware/asm/pedal.s, which explains it. */
const PEDAL = hex(`
  9f8c00fedf6004c0a41014c09f8c00fd0f3e970c0000000000000000000000009f8c00fedf6004c09f8c00fedf6404c1
  8b02ac129f810000012caa12e4189f8c00fedf6804c18b02ac129f810000003caa12e40d9f8c00fedf6414c09f8c00fe
  df6cc00016c09f8c00fb84da970c9f8c00fbe6f0970c000000000000000000008fc01781d02e8b489f8c00fedf6d06c0
  9f8900fedf6eaa08e202c00016900690a8f0ef02a41016909f8c00fedf6f06cda41dc0f0820d16cd9f8100fedf701218
  9f8c00fedf6cc01016c09f8c00fee500971c9f8c00fedf6d16c4d01007818d0397209f8c00e1584206c4b434a41c06c0
  9204b424a41c06c0920497209f8c00e158428b41b05116c1a41c8b41b021c072822116c1a41cc0328b41822116c19f8c
  00fba3e2970c000000000000000000000000000000000000000000000000000000000000000000008fc017819f8900fe
  df6c9f8c00e159ed06c0c401aa10e503c0001690e0349f8c00fedf6004c09f8c00fedf6814c00691a801e2299f8c00fe
  df6404c1ac109f81000003e8aa10e41fc00016909f8c00e159fc06c0a800e217d7a09f8c00fedf6d06c0aa04e3109f89
  00fedf6e0690a800e20ad00f0690a800e201d00b9f8c00fedf6d16c4d02207818d039f8c00fee300970c0690a5f01690
  9f8c00fedf6f06cd9f8100fedf700214a5fdc0f0820d16cd97200000000000009f8c00fedf6ec00016c09f8c00fedf6d
  16c4170817818b489f8c00fb84da971c9f8c00e159fc06c0a800e305c0149f8c00fb898c971c8b84d761c1849f8c00fb
  41f2971c9f8c00fb7e46971c078107089720000000000000000000000000000000000000000000000000000000000000
  00000000000000000000000000000000
`)

/** Assembled from tools/firmware/asm/remote.s, which explains it. */
const REMOTE = hex(`
  17819f8c00e15b7805c29f8c00e15b8a06c0a41c06c1a800e212a820e21da810e336a892e334c005c7f6a801e202c7f5
  c006c0c49f8c00fc025c971ce028a8a2e326a811ef24a41c06c4b47192149f8c00fedf00971ce01ba8a2e319c303aa31
  e516c243aa31e403c273aa31ee10a41c06c08b149f8c00fc9530a800e3039f8c00fc9fb6971c9f8c00fb7e46971c0781
  9720
`)

/** Assembled from tools/firmware/asm/store.s, which explains it. */
const STORE = hex(`
  8fc017819f8c00e15b7805c09f81000001baaa10e36e9f8200e15b8a9f83000001b3c0010620a412a601a5f3e3fbc7f0
  8201e35f9f8c00e15b8a06c9a819ef59a41c06c89f8c00fce488971c9f8c00fb7268971c9f8c00fb3d66971c9f810075
  00009f8200f500009f83000200000410a4411420a442a5c3e3fa9f80000001b0af08b7528b90b4f0b410a6029f8000f5
  0000a602d0319f8c00fb3d70971c8b949f8c00fb926a971cb47992989f8c00e1584206c1b431a41c06c09201b421a41c
  06c09201aa18e3109f8c00e159fc06c0a800e2068b849f8c00fedf12971ce0049f8200e0e86cd008c1249f8c00fb7e58
  971c07818d0397209f8100e15b8c9f83000001b00610a4111620a412a5f3e3fa9720
`)

/** Assembled from tools/firmware/asm/report.s, which explains it. */
const REPORT = hex(`
  9f8c00fee44006c0a800e20b1781d00d9f8c00fee44404c0aa04e20214c4d03607819f8c00fe3868970c9f8c00e15842
  06c4b484a41c06c09204b484a41c06c09204b4849f8c00e159fc06c09204972000000000000000000000000000000000
  17819f8c00e15b7805c0a880e30dd7dd9f8c00fee44414c49f8c00e15b8a06c09f8c00fee44016c0078197208fc01781
  8b48c0009f8c00e0048616c09f8c00e0007c16c09f8900fee4300694a419a804e202d021e0fa8b84b0f4b0b4d01c8b84
  b0f4b094c0308204b4548b80b0f0b010c0718210b42092048b80b080c03182109204d0098b84c0108204d005cf74d003
  07818d0397209f8c00fcca56970c00000000000000000000000000000000000000000000000000000000000000000000
  00000000000000000000000000000000f07d4d503812000000000000000000000000000000000000
`)

/** Assembled from tools/firmware/asm/display.s, which explains it. */
const DISPLAY = hex(`
  9f8c00e155d406c0a810ef08a41c06c4c7f1aa14ef03b470920497209f8c00e1584206c4b434a41c06c09204b424a41c06c0
  9204a414979497200000000000008fc017819f8c00fb672a971c9f8c00e159fc06c0a800e2379f8c00fee800971ca800e231
  d7cd8b48b078b4f8b418c7f082049f80000001b0af04b750a6089f8000750002a6089f8c00fb3d66971c9f8900fee5f0c3e0
  1690a419c0e20680a4181690a419a5f2e3fac20016909f8c00fb3d70971cc1049f8500fee5f0c1069f8c00fb1686971c0781
  8d03972000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000
  000000000000
`)

/** Assembled from tools/firmware/asm/play.s, which explains it. */
const PLAY = hex(`
  8fc017819f8c00e15b7805c09f81000001baaa10e3639f8200e15b8a9f83000001b3c0010620a412a601a5f3e3fbc7f0
  8201e3549f8c00e15b8a06c8a818ef4ea41c06c0b47892089f8c00fb84da971c9f8c00e159fc06c0a800e305c0149f8c
  00fb898c971c9f8c00e158428b80b05016c0a41c8b80b020c071821016c0a41cc031821816c89f8100e155869f8200e1
  53d69f83000001b0d0249f8100e15b8e9f8200e155889f83000001aed01a9f8400e155869f8c00fc0636971c9f8400e1
  53d69f8c00fba4dc971cc1849f8c00fb41f2971c9f8c00fb7e46971c07818d0397200610a4111620a412a5f3e3fa9720
`)

/** Assembled from tools/firmware/asm/role.s, which explains it. */
const ROLE = hex(`
  9f8c00e159fc06c0a800e2089f8c00e155d406c0a810ee0aa820e2069f8c00e1585e06c0a810e202c0009720c01097201781
  8b529792c4018b4dc010820d9f8300fee870aa12e4068b829792aa12e502d7d7123002300781972000000000000000000000
  00000000000000000000000000000000
`)

/** Assembled from tools/firmware/asm/restart.s, which explains it. */
const RESTART = hex(`
  17819f8c00e15b7805c09f8c00e15b8bd00fe30c9f8c00e15b8a06c0a800e218a810e3049f8055504454e01207819720
  a8b0e30d06c0c521aa10e309a41c06c0c531aa10e304a41c06c0c541aa10972083ef9f8c0003fe0014c09f8c00000480
  c00016c09f8101000000a5f1e3fe9f8c0000048106c0cef1821016c0e0ff00009f8c0003fe0004c1c00014c09f805550
  4454aa01e2049f8c00fb026c970c9f8c00ffa000c09014c09f8c00ffa0049f800000010014c09f8c00ffd7c49f8000fe
  dbcc14c09f8c007fc000970c9f8c00e0005405c09f8c00e00068d7aae302c000e0b79f8c00ffd276970c
`)
/** The second part of it, which the main program now starts with. */
const RESTART_BOOT = 0xfedb80

/** Assembled from tools/firmware/asm/settings.s, which explains it. */
const SETTINGS = hex(`
  17819f8c00e15b7805c09f810000017faa10e3349f8200e15b8a9f8300000178c0010620a412a601a5f3e3fbc7f08201
  e3259f8c00fb3d66971c9f8200e15b8a9f8300ff80009f84000001480625a412c076b415c80082500621a41292101630
  a413a5f4e203a5f6e3f4e0f09f8c00fb3d70971c9f8c00fb9322971c07819720
`)

/** Tells the editor what it can ask for: "MP8E", then a level (see FEATURES in memory.ts). */
const FEATURES = Uint8Array.of(...text('MP8E'), 4)

/** Where the code in pedal.s goes. */
const PEDAL_AT = 0xfedd00

const unused = (bytes: Uint8Array): Uint8Array => new Uint8Array(bytes.length).fill(0xff)
const word = (n: number): Uint8Array => Uint8Array.of(n >>> 24, n >>> 16, n >>> 8, n)

export const PATCHES: FirmwarePatch[] = [
  {
    id: 'version-mark',
    since: 1,
    title: 'Own version number',
    about:
      'The version screen shows Kawai’s number, then “Editor” and the number of our release, so you can tell which firmware is installed.',
    edits: [
      { at: 0xfd1c70, from: text('     V2.15      '), to: text(' V2.15 Editor 7 ') },
      // The same screen for the other hardware variant, which only has room for 8 characters.
      { at: 0xfd1c80, from: text(' V1.15 W'), to: text('V1.15 E7') }
    ]
  },
  {
    id: 'pc-requests',
    since: 2,
    title: 'Answers requests from the PC',
    about: 'The PC can start a dump and read the MP8’s memory, without pressing anything on it.',
    edits: [
      // The end of the SysEx handler: messages with an ID that Kawai doesn't use now go to our code
      // (ldi:32 #0xfed800,r12; call @r12).
      { at: 0xfccc0e, from: hex('c410aa04e302d67b'), to: hex('9f8c00fed800971c') },
      { at: 0xfed7f0, from: unused(FEATURES), to: FEATURES },
      // Unused space.
      { at: 0xfed800, from: unused(PC_REQUESTS), to: PC_REQUESTS }
    ]
  },
  {
    id: 'pedal',
    since: 5,
    title: 'More from the foot switch',
    about:
      'Where it changes setups: the pedal goes to the setup chosen in the editor, or to the next slot without a choice, so setups can form a loop. A second press within 0.3 seconds is ignored. Holding it for a second goes back one part.',
    edits: [
      // In the pedal handler: the foot switch went down, then the step to the next setup.
      { at: 0xfbe6b6, from: word(0xfb84da), to: word(PEDAL_AT + 0x20) },
      { at: 0xfbe6d6, from: word(0xfc2678), to: word(PEDAL_AT + 0x80) },
      // One of the calls in the timer interrupt (1 ms), and one in the main loop.
      { at: 0xfb0c6a, from: word(0xfd0f3e), to: word(PEDAL_AT) },
      { at: 0xfb0628, from: word(0xfe3868), to: word(PEDAL_AT + 0x148) },
      // Unused space.
      { at: PEDAL_AT, from: unused(PEDAL), to: PEDAL }
    ]
  },
  {
    id: 'role',
    since: 7,
    title: 'Each setup decides about the foot switch',
    about:
      'A setup can always lead to another one, or never change with the pedal, whatever SYSTEM > Foot SW says. Without a choice of its own, SYSTEM decides as before.',
    edits: [
      // In the pedal handler, instead of reading SYSTEM > Foot SW (ldi:32 #...,r12; call @r12).
      { at: 0xfbe69a, from: hex('9f8c00e1585e06c0'), to: hex('9f8c00fee830971c') },
      { at: 0xfee800, from: unused(ROLE), to: ROLE }
    ]
  },
  {
    id: 'store',
    since: 5,
    title: 'Stores single setups',
    about: 'The editor writes only the setups that you changed, instead of all 256.',
    edits: [{ at: 0xfee100, from: unused(STORE), to: STORE }]
  },
  {
    id: 'play',
    since: 6,
    title: 'Plays setups that are not stored',
    about:
      'While you edit, the MP8 plays your version in its slot, with its name on the display. The pedal works as if it was stored.',
    edits: [{ at: 0xfee600, from: unused(PLAY), to: PLAY }]
  },
  {
    id: 'remote',
    since: 6,
    title: 'Remote control',
    about: 'The editor can choose a setup on the MP8, press its buttons and the foot switch.',
    edits: [{ at: 0xfee000, from: unused(REMOTE), to: REMOTE }]
  },
  {
    id: 'report',
    since: 6,
    title: 'Tells which setup is playing',
    about: 'The editor can follow when you choose another setup on the MP8.',
    // pedal.s calls it in the main loop.
    edits: [{ at: 0xfee300, from: unused(REPORT), to: REPORT }]
  },
  {
    id: 'display',
    since: 6,
    title: 'The display shows the next setup',
    about: 'Where the pedal changes setups, the second line shows which one comes next.',
    edits: [
      // The main page in the table of pages.
      { at: 0xfd2874, from: word(0xfb672a), to: word(0xfee540) },
      { at: 0xfee500, from: unused(DISPLAY), to: DISPLAY }
    ]
  },
  {
    id: 'restart',
    since: 4,
    title: 'Restarts and updates by itself',
    about:
      'The PC can restart the MP8, also into update mode. Later firmware updates need no buttons.',
    edits: [
      // Where Kawai's start-up code enters the main program: ours runs first, then goes on there.
      { at: 0xfb109e, from: word(0xfb026c), to: word(RESTART_BOOT) },
      { at: 0xfedb00, from: unused(RESTART), to: RESTART }
    ]
  },
  {
    id: 'settings',
    since: 4,
    title: 'Takes system settings from the PC',
    about: 'The editor can save the settings of the SYSTEM menu and put them back.',
    edits: [{ at: 0xfedc00, from: unused(SETTINGS), to: SETTINGS }]
  }
]
