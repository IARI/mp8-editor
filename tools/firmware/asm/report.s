/* Tells the PC when the MP8 goes to another setup. Fujitsu FR60; GNU as for fr30-elf.
 *
 *   F0 7D 4D 50 38 07 <1: on, 0: off> F7                    switches it on (off after every start)
 *   F0 7D 4D 50 38 12 <slot / 128> <slot % 128> <mode> F7   the report; mode 1: SETUP, 0: SOUND
 *
 * It doesn't matter whether the buttons, the foot switch, or the PC itself caused the change.
 */
        .equ    MESSAGE,  0xe15b84
        .equ    LENGTH,   0xe15b78
        .equ    CURRENT,  0xe15842
        .equ    MODE,     0xe159fc
        .equ    STATUS_A, 0xe00486      /* running status of the two outputs */
        .equ    STATUS_B, 0xe0007c
        .equ    SEND,     0xfcca56
        .equ    IN_LOOP,  0xfe3868      /* what the main loop called here before */

        .equ    HEAD,     0xfee430
        /* Variables (see the end) */
        .equ    ON,       0xfee440
        .equ    LAST,     0xfee444      /* bank, number, variation, mode as last reported */

        .text
        .org    0                       /* 0xfee300 */
/* In the main loop, all the time (after the part in pedal.s). */
loop:   ldi:32  #ON,r12
        ldub    @r12,r0
        cmp     #0,r0
        beq     1f
        st      rp,@-r15
        call    now
        ldi:32  #LAST,r12
        ld      @r12,r0
        cmp     r0,r4
        beq     2f
        st      r4,@r12
        call    tell
2:      ld      @r15+,rp
1:      ldi:32  #IN_LOOP,r12
        jmp     @r12

/* r4 = bank, number, variation, mode: one byte each */
now:    ldi:32  #CURRENT,r12
        ldub    @r12,r4
        lsl     #8,r4
        add     #1,r12
        ldub    @r12,r0
        or      r0,r4
        lsl     #8,r4
        add     #1,r12
        ldub    @r12,r0
        or      r0,r4
        lsl     #8,r4
        ldi:32  #MODE,r12
        ldub    @r12,r0
        or      r0,r4
        ret

        .org    0x60
/* The request. */
set:    st      rp,@-r15
        ldi:32  #LENGTH,r12
        lduh    @r12,r0
        cmp     #8,r0
        bne     9f
        call    now
        ldi:32  #LAST,r12
        st      r4,@r12                 /* only changes from here on count */
        ldi:32  #MESSAGE+6,r12
        ldub    @r12,r0
        ldi:32  #ON,r12
        stb     r0,@r12
9:      ld      @r15+,rp
        ret

/* Sends the report for r4. */
tell:   stm1    (r8,r9)
        st      rp,@-r15
        mov     r4,r8
        ldi:8   #0,r0
        ldi:32  #STATUS_A,r12
        stb     r0,@r12
        ldi:32  #STATUS_B,r12
        stb     r0,@r12
        ldi:32  #HEAD,r9
3:      ldub    @r9,r4
        add     #1,r9
        cmp     #0,r4
        beq     4f
        call    send
        bra     3b
4:      mov     r8,r4                   /* slot / 128 = the highest bit of the bank */
        lsr     #15,r4
        lsr     #11,r4
        call    send
        mov     r8,r4
        lsr     #15,r4
        lsr     #9,r4
        ldi:8   #3,r0
        and     r0,r4
        lsl     #5,r4
        mov     r8,r0
        lsr     #15,r0
        lsr     #1,r0
        ldi:8   #7,r1
        and     r1,r0
        lsl     #2,r0
        or      r0,r4
        mov     r8,r0
        lsr     #8,r0
        ldi:8   #3,r1
        and     r1,r0
        or      r0,r4
        call    send
        mov     r8,r4
        ldi:8   #1,r0
        and     r0,r4
        call    send
        ldi:8   #0xf7,r4
        call    send
        ld      @r15+,rp
        ldm1    (r8,r9)
        ret

send:   ldi:32  #SEND,r12
        jmp     @r12

        .org    0x130
head:   .byte   0xf0, 0x7d, 0x4d, 0x50, 0x38, 0x12, 0

/* The variables, all 0 at the start. */
        .org    0x140
        .space  8
