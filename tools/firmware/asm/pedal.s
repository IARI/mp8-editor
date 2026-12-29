/* The foot switch with SYSTEM > Foot SW > Setup+. Fujitsu FR60; GNU as for fr30-elf.
 *
 * Kawai's pedal handler (0xFBE67E) steps to the next setup on every press. This changes it:
 *
 * - Any target. The setup being played (the edit buffer) can name the slot that comes next in two
 *   bytes that Kawai doesn't use (127 in every factory setup):
 *     byte 78   target slot / 128 (0 or 1); anything else: no target, the next slot as before
 *     byte 79   target slot % 128
 *   Slots count from 0 (1-1-A) to 255 (8-8-D).
 * - Double presses. A press counts only GUARD ms after the last one that counted, and BOUNCE ms
 *   after the pedal came up.
 * - Holding it goes back. A press changes the setup at once, as nobody knows yet how long it will
 *   last. After HOLD ms it becomes a step back instead: to the setup before the one where it was
 *   pressed. The last 16 steps are remembered until another setup is chosen on the panel.
 *
 * Nothing here writes to flash. The variables lie in this block itself, as it runs from RAM.
 */
        .equ    GUARD,    300
        .equ    BOUNCE,   60
        .equ    HOLD,     1000
        .equ    STEPS,    16

        .equ    TARGET,   0xe155d4      /* edit buffer 0xE15586 + 78 */
        .equ    CURRENT,  0xe15842      /* bank, number, variation: one byte each, from 0 */
        .equ    PEDAL,    0xe159ed      /* the foot switch itself: 0 or 127 */
        .equ    MODE,     0xe159fc      /* 1: SETUP, 0: SOUND */
        .equ    NOTES,    0xfb84da      /* Kawai's: takes care of notes that are still held */
        .equ    TO_SETUP, 0xfb898c      /* r4 = 1: from SOUND to SETUP mode */
        .equ    LOAD,     0xfba3e2      /* loads the setup in slot r4 */
        .equ    LEDS,     0xfb41f2
        .equ    REDRAW,   0xfb7e46
        .equ    IGNORE,   0xfbe6f0      /* the end of the pedal handler */
        .equ    TIMER,    0xfd0f3e      /* what the hooked calls did before */
        .equ    IN_LOOP,  0xfe3868

        /* Variables (see the end) */
        .equ    TIME,     0xfedf60      /* ms since the start */
        .equ    PRESSED,  0xfedf64      /* time of the last press that counted */
        .equ    DOWN,     0xfedf68      /* last time the pedal was seen down */
        .equ    ARMED,    0xfedf6c      /* 1: this press can still become a step back */
        .equ    EXPECT,   0xfedf6d      /* the slot that the pedal went to */
        .equ    COUNT,    0xfedf6e      /* length of the list of steps */
        .equ    TOP,      0xfedf6f      /* its newest entry */
        .equ    LIST,     0xfedf70

        .text
        .org    0                       /* 0xfedd00 */

/* In the timer interrupt, every ms. */
timer:  ldi:32  #TIME,r12
        ld      @r12,r0
        add     #1,r0
        st      r0,@r12
        ldi:32  #TIMER,r12
        jmp     @r12

        .org    0x20
/* In the pedal handler, when the foot switch goes down: does this press count? */
gate:   ldi:32  #TIME,r12
        ld      @r12,r0
        ldi:32  #PRESSED,r12
        ld      @r12,r1
        mov     r0,r2
        sub     r1,r2
        ldi:32  #GUARD,r1
        cmp     r1,r2
        bc      1f
        ldi:32  #DOWN,r12
        ld      @r12,r1
        mov     r0,r2
        sub     r1,r2
        ldi:32  #BOUNCE,r1
        cmp     r1,r2
        bc      1f
        ldi:32  #PRESSED,r12
        st      r0,@r12
        ldi:32  #ARMED,r12
        ldi:8   #0,r0
        stb     r0,@r12
        ldi:32  #NOTES,r12
        jmp     @r12
1:      ldi:32  #IGNORE,r12             /* leaves the handler instead of returning to it */
        jmp     @r12

        .org    0x80
/* In the pedal handler, in SETUP mode: go to the next setup. */
step:   stm1    (r8,r9)
        st      rp,@-r15
        call    current
        mov     r4,r8
        ldi:32  #EXPECT,r12
        ldub    @r12,r0
        ldi:32  #COUNT,r9
        cmp     r0,r8
        beq     1f
        ldi:8   #0,r0                   /* chosen on the panel: forget the steps */
        stb     r0,@r9
1:      ldub    @r9,r0
        cmp     #STEPS-1,r0
        bhi     2f
        add     #1,r0
        stb     r0,@r9
2:      ldi:32  #TOP,r12
        ldub    @r12,r13
        add     #1,r13
        ldi:8   #STEPS-1,r0
        and     r0,r13
        stb     r13,@r12
        ldi:32  #LIST,r1
        stb     r8,@(r13,r1)
        ldi:32  #ARMED,r12
        ldi:8   #1,r0
        stb     r0,@r12
        ldi:32  #TARGET,r12
        ldub    @r12,r0
        cmp     #1,r0
        bhi     3f
        add     #1,r12
        ldub    @r12,r4
        ldi:8   #0x7f,r2
        cmp     r2,r4
        bhi     3f
        lsl     #7,r0
        or      r0,r4
        bra     4f
3:      mov     r8,r4
        add     #1,r4
        extub   r4
4:      ldi:32  #EXPECT,r12
        stb     r4,@r12
        call    goto
        ld      @r15+,rp
        ldm1    (r8,r9)
        ret

/* The current slot. */
current:
        ldi:32  #CURRENT,r12
        ldub    @r12,r4
        lsl     #3,r4
        add     #1,r12
        ldub    @r12,r0
        or      r0,r4
        lsl     #2,r4
        add     #1,r12
        ldub    @r12,r0
        or      r0,r4
        ret

/* Sets the current slot to r4 and loads it. */
goto:   ldi:32  #CURRENT,r12
        mov     r4,r1
        lsr     #5,r1
        stb     r1,@r12
        add     #1,r12
        mov     r4,r1
        lsr     #2,r1
        ldi:8   #7,r2
        and     r2,r1
        stb     r1,@r12
        add     #1,r12
        ldi:8   #3,r2
        mov     r4,r1
        and     r2,r1
        stb     r1,@r12
        ldi:32  #LOAD,r12
        jmp     @r12

        .org    0x148
/* In the main loop, all the time. */
loop:   stm1    (r8,r9)
        st      rp,@-r15
        ldi:32  #ARMED,r9
        ldi:32  #PEDAL,r12
        ldub    @r12,r0
        ldi:8   #0x40,r1
        cmp     r1,r0
        bnc     1f
        ldi:8   #0,r0                   /* it is up */
        stb     r0,@r9
        bra     9f
1:      ldi:32  #TIME,r12
        ld      @r12,r0
        ldi:32  #DOWN,r12
        st      r0,@r12
        ldub    @r9,r1
        cmp     #0,r1
        beq     9f
        ldi:32  #PRESSED,r12
        ld      @r12,r1
        sub     r1,r0
        ldi:32  #HOLD,r1
        cmp     r1,r0
        bc      9f
        ldi:8   #0,r0                   /* only once per press */
        stb     r0,@r9
        ldi:32  #MODE,r12
        ldub    @r12,r0
        cmp     #0,r0
        beq     9f
        call    current
        ldi:32  #EXPECT,r12
        ldub    @r12,r0
        cmp     r0,r4
        bne     9f                      /* another setup was chosen meanwhile */
        ldi:32  #COUNT,r9
        ldub    @r9,r0
        cmp     #0,r0
        beq     9f
        call    pop                     /* where the pedal was pressed */
        ldub    @r9,r0
        cmp     #0,r0
        beq     2f
        call    pop                     /* and the one before */
2:      ldi:32  #EXPECT,r12
        stb     r4,@r12
        call    jump
9:      ld      @r15+,rp
        ldm1    (r8,r9)
        ldi:32  #IN_LOOP,r12
        jmp     @r12

/* Takes the last step (r4) off the list; r9 = address of its length. */
pop:    ldub    @r9,r0
        add2    #-1,r0
        stb     r0,@r9
        ldi:32  #TOP,r12
        ldub    @r12,r13
        ldi:32  #LIST,r1
        ldub    @(r13,r1),r4
        add2    #-1,r13
        ldi:8   #STEPS-1,r0
        and     r0,r13
        stb     r13,@r12
        ret

        .org    0x200
/* Also for remote.s: forget the steps, then jump. */
choose: ldi:32  #COUNT,r12
        ldi:8   #0,r0
        stb     r0,@r12
        ldi:32  #EXPECT,r12
        stb     r4,@r12

        .org    0x212
/* Also for store.s: goes to slot r4 with everything that Kawai's pedal handler does for it. */
jump:   st      r8,@-r15
        st      rp,@-r15
        mov     r4,r8
        ldi:32  #NOTES,r12
        call    @r12
        ldi:32  #MODE,r12
        ldub    @r12,r0
        cmp     #0,r0
        bne     1f
        ldi:8   #1,r4
        ldi:32  #TO_SETUP,r12
        call    @r12
1:      mov     r8,r4
        call    goto
        ldi:8   #0x18,r4
        ldi:32  #LEDS,r12
        call    @r12
        ldi:32  #REDRAW,r12
        call    @r12
        ld      @r15+,rp
        ld      @r15+,r8
        ret

/* The variables, all 0 at the start. */
        .org    0x260
        .space  0x20
