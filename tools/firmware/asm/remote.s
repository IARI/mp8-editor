/* Lets the PC use the foot switch and choose setups. Fujitsu FR60; GNU as for fr30-elf.
 *
 *   F0 7D 4D 50 38 06 00 <slot / 128> <slot % 128> F7     go to a setup
 *   F0 7D 4D 50 38 06 01 <1: down, 0: up> F7              foot switch
 *   F0 7D 4D 50 38 06 02 <button> <1: down, 0: up> F7     button on the panel
 *
 * The foot switch goes through Kawai's code for the real one, so it does whatever SYSTEM > Foot SW
 * says. Buttons go to the two routines that Kawai's panel scan calls; their codes are listed in
 * src/shared/mp8/panel.ts. 24 to 27 (hex) are no buttons of the MP8 and hang it, so they are
 * refused. Two buttons held together can't be done this way. The PC reads the current slot from memory (0xE15842). Called from pc-requests.s.
 */
        .equ    MESSAGE,  0xe15b84
        .equ    LENGTH,   0xe15b78
        .equ    INPUT,    0xfc025c      /* r4 = 12: foot switch, r5 = its position, r6 = the old one */
        .equ    CHOOSE,   0xfedf00      /* pedal.s */
        .equ    BUTTON_DOWN, 0xfc9530   /* r4 = button */
        .equ    BUTTON_UP, 0xfc9fb6
        .equ    REDRAW,   0xfb7e46

        .text
        .org    0                       /* 0xfee000 */
remote: st      rp,@-r15
        ldi:32  #LENGTH,r12
        lduh    @r12,r2
        ldi:32  #MESSAGE+6,r12
        ldub    @r12,r0
        add     #1,r12
        ldub    @r12,r1
        cmp     #0,r0
        beq     choose
        cmp     #2,r0
        beq     button
        cmp     #1,r0
        bne     9f
        cmp     #9,r2
        bne     9f
        ldi:8   #0,r5
        ldi:8   #0x7f,r6
        cmp     #0,r1
        beq     1f
        ldi:8   #0x7f,r5
        ldi:8   #0,r6
1:      ldi:8   #12,r4
        ldi:32  #INPUT,r12
        call    @r12
        bra     9f
choose: cmp     #10,r2
        bne     9f
        cmp     #1,r1
        bhi     9f
        add     #1,r12
        ldub    @r12,r4
        lsl     #7,r1
        or      r1,r4
        ldi:32  #CHOOSE,r12
        call    @r12
        bra     9f
button: cmp     #10,r2
        bne     9f
        ldi:8   #0x30,r3
        cmp     r3,r1
        bnc     9f
        ldi:8   #0x24,r3
        cmp     r3,r1
        bc      2f
        ldi:8   #0x27,r3
        cmp     r3,r1
        bls     9f
2:      add     #1,r12
        ldub    @r12,r0
        mov     r1,r4
        ldi:32  #BUTTON_DOWN,r12
        cmp     #0,r0
        bne     3f
        ldi:32  #BUTTON_UP,r12
3:      call    @r12
        ldi:32  #REDRAW,r12
        call    @r12
9:      ld      @r15+,rp
        ret
