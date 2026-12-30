/* Shows on the display where the foot switch goes next. Fujitsu FR60; GNU as for fr30-elf.
 *
 * In SETUP mode, Kawai's main page shows the name of the setup in the first line and leaves the
 * second one empty. Where the foot switch changes the setup (role.s), it now shows the next one:
 *
 *    1 Afrika
 *   >2 Afrika Solo
 *
 * The setup being played (the edit buffer) can name the slot that comes next in two bytes that
 * Kawai doesn't use (127 in every factory setup):
 *   byte 78   slot / 128 (0 or 1); 2: the pedal does something else, see role.s;
 *             anything else: the next slot, as with Kawai's firmware
 *   byte 79   slot % 128
 * Slots count from 0 (1-1-A) to 255 (8-8-D).
 */
        .equ    TARGET,   0xe155d4      /* edit buffer 0xE15586 + 78 */
        .equ    CURRENT,  0xe15842      /* bank, number, variation: one byte each, from 0 */
        .equ    MODE,     0xe159fc      /* 1: SETUP, 0: SOUND */
        .equ    STEPS,    0xfee800      /* role.s: r0 = 1 if the pedal changes setups */
        .equ    STORED,   0x750000      /* 128 setups, then 128 more at 0x760000 */
        .equ    SIZE,     432
        .equ    PAGE,     0xfb672a      /* draws Kawai's main page */
        .equ    WRITE,    0xfb1686      /* r4 = position, r5 = text, r6 = length */
        .equ    CACHE_OFF, 0xfb3d66
        .equ    CACHE_ON, 0xfb3d70
        .equ    LINE,     0xfee5f0      /* 16 characters */

        .text
        .org    0                       /* 0xfee500 */
/* r4 = the slot that comes next. Also for pedal.s. */
next:   ldi:32  #TARGET,r12
        ldub    @r12,r0
        cmp     #1,r0
        bhi     1f
        add     #1,r12
        ldub    @r12,r4
        ldi:8   #0x7f,r1
        cmp     r1,r4
        bhi     1f
        lsl     #7,r0
        or      r0,r4
        ret
1:      ldi:32  #CURRENT,r12
        ldub    @r12,r4
        lsl     #3,r4
        add     #1,r12
        ldub    @r12,r0
        or      r0,r4
        lsl     #2,r4
        add     #1,r12
        ldub    @r12,r0
        or      r0,r4
        add     #1,r4
        extub   r4
        ret

        .org    0x40
/* Called instead of PAGE. */
page:   stm1    (r8,r9)
        st      rp,@-r15
        ldi:32  #PAGE,r12
        call    @r12
        ldi:32  #MODE,r12
        ldub    @r12,r0
        cmp     #0,r0
        beq     9f
        ldi:32  #STEPS,r12
        call    @r12
        cmp     #0,r0
        beq     9f
        call    next
        mov     r4,r8
        lsr     #7,r8
        lsl     #15,r8
        lsl     #1,r8                   /* the sector */
        ldi:8   #0x7f,r0
        and     r0,r4
        ldi:32  #SIZE,r0
        mul     r0,r4
        mov     mdl,r0
        add     r0,r8
        ldi:32  #STORED+2,r0
        add     r0,r8                   /* the name */
        ldi:32  #CACHE_OFF,r12
        call    @r12
        ldi:32  #LINE,r9
        ldi:8   #0x3e,r0                /* > */
        stb     r0,@r9
        add     #1,r9
        ldi:8   #14,r2
2:      ldub    @r8,r0
        add     #1,r8
        stb     r0,@r9
        add     #1,r9
        add2    #-1,r2
        bne     2b
        ldi:8   #0x20,r0
        stb     r0,@r9
        ldi:32  #CACHE_ON,r12
        call    @r12
        ldi:8   #16,r4
        ldi:32  #LINE,r5
        ldi:8   #16,r6
        ldi:32  #WRITE,r12
        call    @r12
9:      ld      @r15+,rp
        ldm1    (r8,r9)
        ret

        .org    0xf0
        .space  16                      /* LINE */
