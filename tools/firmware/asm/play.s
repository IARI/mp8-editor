/* Plays a setup that the PC sends, without storing it. Fujitsu FR60; GNU as for fr30-elf.
 *
 *   F0 7D 4D 50 38 08 <slot / 128> <slot % 128> <432 bytes> <checksum> F7       (see pc-requests.s)
 *
 * The 7-bit sum of everything between 08 and F7 is zero. Kawai's own message for this (Dump
 * Current) ends in SOUND mode, where the display doesn't show the setup and the next press of the
 * foot switch only goes back to the stored one. This does what Kawai's code does when it loads a
 * stored setup (0xFBA3E2), only that the data comes from the message. So the MP8 is at that slot in
 * SETUP mode, and the foot switch goes on from there. Nothing here writes to flash.
 */
        .equ    MESSAGE,  0xe15b84
        .equ    LENGTH,   0xe15b78
        .equ    SIZE,     432
        .equ    CURRENT,  0xe15842      /* bank, number, variation: one byte each, from 0 */
        .equ    MODE,     0xe159fc      /* 1: SETUP, 0: SOUND */
        .equ    BUFFER,   0xe15586      /* the setup being played */
        .equ    BEFORE,   0xe153d6      /* the one before, which Kawai's code compares with */
        .equ    NOTES,    0xfb84da      /* takes care of notes that are still held */
        .equ    TO_SETUP, 0xfb898c      /* r4 = 1: from SOUND to SETUP mode */
        .equ    FADERS,   0xfc0636      /* r4 = setup: how far zone and MIDI values are apart */
        .equ    APPLY,    0xfba4dc      /* r4 = BEFORE: sets up the sounds for BUFFER */
        .equ    LEDS,     0xfb41f2
        .equ    REDRAW,   0xfb7e46

        .text
        .org    0                       /* 0xfee600 */
play:   stm1    (r8,r9)
        st      rp,@-r15
        ldi:32  #LENGTH,r12
        lduh    @r12,r0
        ldi:32  #6+2+SIZE+2,r1
        cmp     r1,r0
        bne     9f
        ldi:32  #MESSAGE+6,r2
        ldi:32  #2+SIZE+1,r3
        ldi:8   #0,r1
1:      ldub    @r2,r0
        add     #1,r2
        add     r0,r1
        add2    #-1,r3
        bne     1b
        ldi:8   #0x7f,r0
        and     r0,r1
        bne     9f
        ldi:32  #MESSAGE+6,r12
        ldub    @r12,r8
        cmp     #1,r8
        bhi     9f
        add     #1,r12
        ldub    @r12,r0
        lsl     #7,r8
        or      r0,r8                   /* the slot */

        ldi:32  #NOTES,r12
        call    @r12
        ldi:32  #MODE,r12
        ldub    @r12,r0
        cmp     #0,r0
        bne     2f
        ldi:8   #1,r4
        ldi:32  #TO_SETUP,r12
        call    @r12
2:      ldi:32  #CURRENT,r12
        mov     r8,r0
        lsr     #5,r0
        stb     r0,@r12
        add     #1,r12
        mov     r8,r0
        lsr     #2,r0
        ldi:8   #7,r1
        and     r1,r0
        stb     r0,@r12
        add     #1,r12
        ldi:8   #3,r1
        and     r1,r8
        stb     r8,@r12

        ldi:32  #BUFFER,r1
        ldi:32  #BEFORE,r2
        ldi:32  #SIZE,r3
        call    copy
        /* Kawai's code keeps the first two bytes, too. */
        ldi:32  #MESSAGE+8+2,r1
        ldi:32  #BUFFER+2,r2
        ldi:32  #SIZE-2,r3
        call    copy
        ldi:32  #BUFFER,r4
        ldi:32  #FADERS,r12
        call    @r12
        ldi:32  #BEFORE,r4
        ldi:32  #APPLY,r12
        call    @r12
        ldi:8   #0x18,r4
        ldi:32  #LEDS,r12
        call    @r12
        ldi:32  #REDRAW,r12
        call    @r12
9:      ld      @r15+,rp
        ldm1    (r8,r9)
        ret

/* r3 bytes from r1 to r2 */
copy:   ldub    @r1,r0
        add     #1,r1
        stb     r0,@r2
        add     #1,r2
        add2    #-1,r3
        bne     copy
        ret
