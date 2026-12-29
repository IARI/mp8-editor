/* Restarts the MP8 from the PC, if wanted into update mode. Fujitsu FR60; GNU as for fr30-elf.
 *
 *   F0 7D 4D 50 38 03 <0: normal start, 1: update mode via USB> 52 53 54 F7     (see pc-requests.s)
 *
 * The watchdog resets the processor as completely as switching it on does. Kawai's start-up code
 * clears the external RAM, so the wish for update mode waits in the processor's own RAM. `boot`
 * runs first in the main program and finds it there. It then does what Kawai's start-up code does
 * when 6, 7 and 8 of the upper row are held: set the two button words and jump to the updater.
 *
 * The updater has no way to restart the MP8 when it is done. It runs from a copy in RAM, and `boot`
 * adds a command to that copy only; the updater in flash is never touched:
 *
 *   F0 40 7F 70 7F 7F 02 52 53 54 F7
 *
 * Holding 6, 7 and 8 works without any of this: the buttons are checked before the main program.
 */
        .equ    MESSAGE,  0xe15b84
        .equ    LENGTH,   0xe15b78
        .equ    FLAG,     0x3fe00       /* processor's RAM, 512 bytes below the top of the stack */
        .equ    MAGIC,    0x55504454
        .equ    MAIN,     0xfb026c      /* Kawai's main program */
        .equ    BUTTONS,  0xffa000      /* two words: 9 and 0x100 = upper row 6, 7, 8 */
        .equ    UPDATER,  0x7fc000
        .equ    COMMAND2, 0xffd7c4      /* updater's command table (RAM copy), entry 02: unused */
        .equ    IGNORE,   0xffd276      /* the updater's way out of a command */
        .equ    U_MESSAGE, 0xe00061
        .equ    U_LENGTH, 0xe00054
        .equ    RSRR,     0x480         /* writing it starts the watchdog */
        .equ    STCR,     0x481         /* bit 4 = 0: software reset */

        .text
        .org    0                       /* 0xfedb00: from pc-requests.s */
request:
        st      rp,@-r15
        ldi:32  #LENGTH,r12
        lduh    @r12,r0
        ldi:32  #MESSAGE+7,r12
        call    confirmed
        bne     9f
        ldi:32  #MESSAGE+6,r12
        ldub    @r12,r0
        cmp     #0,r0
        beq     reset
        cmp     #1,r0
        bne     9f
        ldi:32  #MAGIC,r0
        bra     reset
9:      ld      @r15+,rp
        ret

/* Sets Z if the message is 11 bytes long (r0) and has "RST" at r12. Only an exact request may
 * restart: in the middle of an update that would leave half a firmware. */
confirmed:
        cmp     #11,r0
        bne     8f
        ldub    @r12,r0
        ldi:8   #0x52,r1
        cmp     r1,r0
        bne     8f
        add     #1,r12
        ldub    @r12,r0
        ldi:8   #0x53,r1
        cmp     r1,r0
        bne     8f
        add     #1,r12
        ldub    @r12,r0
        ldi:8   #0x54,r1
        cmp     r1,r0
8:      ret

reset:                                  /* r0 = what to leave for `boot` */
        andccr  #0xef                   /* no interrupts from here on */
        ldi:32  #FLAG,r12
        st      r0,@r12
        ldi:32  #RSRR,r12
        ldi:8   #0,r0
        stb     r0,@r12
        ldi:32  #0x1000000,r1           /* about a second, much longer than the watchdog takes */
1:      add2    #-1,r1
        bne     1b
        ldi:32  #STCR,r12               /* never reached if the watchdog works */
        ldub    @r12,r0
        ldi:8   #0xef,r1
        and     r1,r0
        stb     r0,@r12
2:      bra     2b

        .org    0x80                    /* 0xfedb80: the main program starts here */
boot:   ldi:32  #FLAG,r12
        ld      @r12,r1
        ldi:8   #0,r0
        st      r0,@r12                 /* only once, whatever happens */
        ldi:32  #MAGIC,r0
        cmp     r0,r1
        beq     3f
        ldi:32  #MAIN,r12
        jmp     @r12
3:      ldi:32  #BUTTONS,r12
        ldi:8   #9,r0
        st      r0,@r12
        ldi:32  #BUTTONS+4,r12
        ldi:32  #0x100,r0
        st      r0,@r12
        ldi:32  #COMMAND2,r12
        ldi:32  #0xfedb00+finish-request,r0
        st      r0,@r12
        ldi:32  #UPDATER,r12
        jmp     @r12

/* The updater's command 02. Like its own commands, it leaves through IGNORE. */
finish: ldi:32  #U_LENGTH,r12
        lduh    @r12,r0
        ldi:32  #U_MESSAGE+7,r12
        call    confirmed
        bne     4f
        ldi:8   #0,r0
        bra     reset
4:      ldi:32  #IGNORE,r12
        jmp     @r12
