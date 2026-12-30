/* What the foot switch does in the setup being played. Fujitsu FR60; GNU as for fr30-elf.
 *
 * Kawai only has the global choice SYSTEM > Foot SW: with Setup+ the pedal changes setups, else it
 * does what the setup says (a control change, or the function of the SW button). Here, a setup can
 * decide for itself, in a byte that Kawai doesn't use (127 in every factory setup):
 *   byte 78   0 or 1: the pedal goes to the slot named by bytes 78 and 79, see display.s
 *             2: the pedal never changes the setup
 *             anything else: as SYSTEM > Foot SW says
 * In SOUND mode no setup is being played, so SYSTEM decides.
 */
        .equ    CHOICE,   0xe155d4      /* edit buffer 0xE15586 + 78 */
        .equ    MODE,     0xe159fc      /* 1: SETUP, 0: SOUND */
        .equ    FOOT_SW,  0xe1585e      /* 1: Setup+ */
        .equ    LAST,     0xfee870      /* what the last press did, for each of the two inputs */

        .text
        .org    0                       /* 0xfee800 */
/* r0 = 1: a press changes the setup now, else 0. Only uses r0 and r12. */
steps:  ldi:32  #MODE,r12
        ldub    @r12,r0
        cmp     #0,r0
        beq     1f
        ldi:32  #CHOICE,r12
        ldub    @r12,r0
        cmp     #1,r0
        bls     3f
        cmp     #2,r0
        beq     2f
1:      ldi:32  #FOOT_SW,r12
        ldub    @r12,r0
        cmp     #1,r0
        beq     3f
2:      ldi:8   #0,r0
        ret
3:      ldi:8   #1,r0
        ret

        .org    0x30
/* In Kawai's pedal handler, instead of reading FOOT_SW: r0 = 1 if this event changes setups or
 * belongs to a press that did. r4 = which input (0: the foot switch, 1: another
 * one, which Kawai doesn't pass on to MIDI zones), r5 = its position, r8 = the one before.
 * Must keep r4 to r11.
 *
 * Letting go belongs to the press, although another setup may be playing by then: a control change
 * that a press switched on is switched off again, and none is sent for a press that changed setups.
 */
event:  st      rp,@-r15
        mov     r5,r2
        extub   r2
        ldi:8   #0x40,r1
        mov     r4,r13
        ldi:8   #1,r0
        and     r0,r13
        ldi:32  #LAST,r3
        cmp     r1,r2
        bc      1f                      /* it is up */
        mov     r8,r2
        extub   r2
        cmp     r1,r2
        bnc     1f                      /* it was down before */
        call    steps
        stb     r0,@(r13,r3)
1:      ldub    @(r13,r3),r0
        ld      @r15+,rp
        ret

/* The variables, 0 at the start. */
        .org    0x70
        .space  4
