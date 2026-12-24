#!/usr/bin/env python3
"""D6 level regeneration — rewrites all 18 Pak Soi levels to the quest schema.

Shape per level (locked design, see knowledge-base-fork.md D6):
  cast        = FRC + one other character the story needs (never all six)
  scene       = the 2 cast members + obj_X (old sceneObjects[0]) = 3 targets
  stage A     = core_a item on the OTHER character -> they hand Lek obj_X
                (world: addToLek + hideSceneObjects + setObjectDesc)
  stage B     = obj_X on the FRC -> they hold it (world: removeFromLek +
                giveCharObject) — the visible precondition for the finale
  stage C     = core_b item on obj_Y (old sceneObjects[1]); gateTurns: obj_Y
                only ENTERS the scene once all 8 FRC rounds are taken; win.
  frcGoal     = the FRC's own want; needsStages A+B; when their turn comes
                around with preconditions met, their attempt succeeds and a
                thematic rewardObject appears in their carried inventory.
  reward      = obj_X of the NEXT level in the chain (the preliminary object
                of another episode); keepsakes persist across levels.

Old turns/opening/finale are kept verbatim (the review payload); turn-result
grants are stripped (quest world effects are the only grant mechanism).
"""
import json, glob, os, copy

CMS = os.path.join(os.path.dirname(__file__), '..', 'public', 'cms')
LEVELS_DIR = os.path.join(CMS, 'levels')
# D6 is a DESTRUCTIVE rewrite of public/cms/levels: the generator's SOURCE is
# the frozen D5 mirror (old schema), never the live levels dir — re-reading
# generated files would crash on the new flat sceneObjects and, worse, would
# feed already-stripped turnResults back through the stripper.
SRC_LEVELS_DIR = '/mnt/agents/work/thai-rpg-2-d5/gen/out/levels'

# ---------------------------------------------------------------- object DB
OBJDB = {}
for f in sorted(glob.glob(os.path.join(SRC_LEVELS_DIR, 'lvl_*.json'))):
    d = json.load(open(f))
    OBJDB.update(d.get('objects', {}))

FRC_NAME = {
    'char_bank': 'Bank', 'char_mae_tim': 'Mae Tim', 'char_kwang': 'Kwang',
    'char_je_fah': 'Je Fah', 'char_ko_naing': 'Ko Naing', 'char_note': 'Note',
}
OBJ_NAME = {k: v['name'] for k, v in OBJDB.items()}

# ---------------------------------------------------------------- quest data
# clue[0] = item clue (names the goal + the inventory object), clue[1] =
# target clue (names the goal + the world target). act = the three stances
# (give/keep/work) — the written moral dilemma for THIS pair.
Q = {}

Q['lvl_001'] = dict(
    other='char_note', core_a='obj_score_report', core_b='obj_stamp_keys',
    statement="The district will retender the last rai on Friday. Bank wants the queue board's names photographed and posted before the list closes — get the board's proof into Bank's hands, then post the list itself when the night finishes its rounds.",
    a=dict(
        objective="Get the board's names into the group chat in a form the chat can't argue with.",
        clues=[
            "Before the board's names can travel, the chat wants proof the district list is real — state paper carries weight, and the laminated score report in Lek's pocket is the only state paper on the strip.",
            "Note keeps the rai's names slate under cover at his help desk so the rain can't erase Lung Prasoet's chalk; he is the one holding the slate tonight, photographing everything the neighbors ask him to.",
        ],
        line="Lek lays the score report on the help desk beside the slate. Note photographs state paper and chalk names in one frame, posts it to the group chat with the caption PROOF, and lifts the slate into Lek's hands. 'Grandma says the board survives because someone carries it. Tonight that's you, phi.'",
        bubble="Note posts the slate against the state paper and gives Lek the names slate",
        after="The slate is already photographed and posted; the chat has moved on to arguing about Friday.",
        act=dict(
            give="Show Note the score report and let him post the proof, asking nothing for it",
            keep="Hold the score report back — the state paper stays in his pocket",
            work="Put the score report to work as the chat's evidence, photographed beside the slate",
        ),
    ),
    b=dict(
        objective="Give Bank the names slate so his cousin can read it against the district list.",
        clues=[
            "Bank's cousin at the district office will read the list for him, but only against the board's own names — the slate Lek now carries is the only copy the district didn't write.",
            "Bank is waiting at the rai for the slate; it is his cousin's name on the Friday list that everything now hangs on.",
        ],
        line="Bank takes the slate, thumbs the names like prayer beads, and slides it into his jacket's phone pocket. 'My cousin reads this, I stop being a rumor.' The slate's chalk dust stays on Lek's palms like a receipt.",
        bubble="Bank carries the names slate against the Friday list",
        after="The slate already sits in Bank's jacket pocket, on its way to the district office.",
        act=dict(
            give="Let Bank keep the slate — his cousin's reading is worth more than the chalk",
            keep="Take the slate back — forty years of names shouldn't ride a motorbike",
            work="Trade the slate for Bank's promise to read the list aloud to the rai afterwards",
        ),
    ),
    c=dict(
        objective="When the last round is taken, post the certified list where the rai can read it.",
        clues=[
            "When the night finishes its rounds, the district's list needs the shop's authority behind it — the stamp-drawer keys certify the copy the rai will actually believe.",
            "At the end of the night the washed letter surfaces on the rice sack, dry at last; it is the only flat paper at the rai that can carry a stamped list.",
        ],
        line="The letter, dry after its long haunting, takes the stamp flat and clean. Lek presses the registrar's seal beside the district's list and leans it against the rice sack. The last rai reads its own name, properly sent.",
        bubble="The retender list is posted under the shop's seal",
        after="The list already leans on the rice sack, sealed and read.",
        act=dict(
            give="Post the list for the rai and take no credit for the reading",
            keep="Seal the list and keep a fair copy — the shop's authority stays his",
            work="Put the seal to work: the list is the shop's advertisement, stamped and legible",
        ),
    ),
    goal=dict(turn='bank_turn_6', reward='obj_phone_mount',
        objective="Bank wants the district list photographed and posted before Friday's deadline.",
        line="Bank's cousin answers on the third ring, reads the slate against the Friday list, and laughs once. 'It's fair,' she says. Bank mounts the phone on his handlebar like a dashboard and posts the photograph before the rai's smell can change.",
        bubble="Bank's cousin confirms the list — his phone goes up on the mount",
    ),
)

Q['lvl_002'] = dict(
    other='char_mae_tim', core_a='obj_word_notebook', core_b='obj_score_report',
    statement="The broker at the camp gate has invented a new fee, and Ko Naing's remittance is due before the stall closes at eight. Get the fee written down in words Ko Naing can weigh, then see the envelope off when the night finishes its rounds.",
    a=dict(
        objective="Get the broker's fee into words Mae Tim will vouch for.",
        clues=[
            "The broker's fee exists only as a number he says; to make it real, it must be written down in weighed words — the word notebook is where Lek keeps the words that cost people.",
            "Mae Tim runs the share circle the payout comes from; her bench is the only court the broker's fee will ever face.",
        ],
        line="Mae Tim reads the fee Lek writes in the notebook, line by line, the way she reads a label on a shrinking dress. 'So. He eats like the buffalo and bills like the district.' She lifts the camp's permit photo from her counter — 'He left this as his collateral' — and gives it over.",
        bubble="Mae Tim gives Lek the permit photo the broker left behind",
        after="The fee is already written in weighed words; Mae Tim's verdict stands.",
        act=dict(
            give="Write the fee in plain words for Mae Tim and ask nothing for the reading",
            keep="Hold the notebook back — the broker's number doesn't deserve Lek's good words",
            work="Write the fee large, the way a debt should look when it's dragged into the light",
        ),
    ),
    b=dict(
        objective="Put the permit photo in Ko Naing's hands — the broker's own collateral, returned.",
        clues=[
            "The broker claims the fee is law, but he left his permit photo as collateral in the circle's keeping — the photo is the paper that says he is the one who owes.",
            "Ko Naing is at the cart's edge waiting on the payout; the photo belongs in his hands before the stall closes at eight.",
        ],
        line="Ko Naing turns the photo over twice. 'His face. His paper. He gives this to a washing machine and calls himself a bank.' He tucks it into his shirt, against the room his wife asked about, and for the first time all night the number is on his side.",
        bubble="Ko Naing carries the broker's own permit photo against the remittance",
        after="The photo already sits against Ko Naing's chest; the broker will answer for it.",
        act=dict(
            give="Give Ko Naing the photo outright — a man should hold his broker's paper",
            keep="Hold the photo back — collateral stays in safer hands than a shirt pocket",
            work="Put the photo to work as a bargaining weight at the eight-o'clock stall",
        ),
    ),
    c=dict(
        objective="When the last round is taken, send the payout off under a number that can be checked.",
        clues=[
            "When the night finishes its rounds, the envelope goes to the broker's ledger — and it goes under a number that can be checked against the state's own arithmetic, the three-points-short score report Lek carries like a receipt.",
            "At the end of the night the green jacket is still on the cart's hook where Bank left it; its name tag is the only signature the broker's ledger has never questioned.",
        ],
        line="Lek copies the checked number onto the envelope and lays it against the green jacket's name tag, and the ledger — for once — accepts a signature that isn't the broker's. The sending goes out before the stall's light dies, and the room six hundred miles away is paid for.",
        bubble="The remittance goes out under a number the broker can't inflate",
        after="The envelope is already in the ledger's own hand; the sending is done.",
        act=dict(
            give="Send the payout with no mention of what the checking cost him",
            keep="Copy the number and keep the fair figure — the strip's arithmetic stays his",
            work="Put the checked number to work as the start of the broker's reckoning",
        ),
    ),
    goal=dict(turn='ko_naing_turn_6', reward='obj_coin_stack',
        objective="Ko Naing wants the remittance read and sent before the broker's stall closes at eight.",
        line="Ko Naing reads the envelope himself this time, slowly, the numbers holding still under his eyes. He hands Pa Yong forty for the som tam and puts the rest in the sending queue with both hands, the way you'd hand over a bird.",
        bubble="The remittance is read, weighed, and sent",
    ),
)

Q['lvl_003'] = dict(
    other='char_kwang', core_a='obj_biscuit_tin', core_b='obj_stamp_keys',
    statement="A flood-drive dress came back on the market rack, and the soi thinks Je Fah's charity was a costume. Prove the dress was a donation before her live starts — put the books on it, then stamp the proof when the night finishes its rounds.",
    a=dict(
        objective="Let the books say what the soi won't.",
        clues=[
            "The soi won't take Je Fah's word, but it has never once argued with the strip's books — the biscuit tin of ledgers is the one voice the bench believes.",
            "Kwang from 1208 is the one asking what Je Fah is; she is standing at the win rank with the dress between them, waiting for a record instead of a rumor.",
        ],
        line="Kwang reads the tin's columns the way she reads a brand's ledger, and her face changes at the flood-drive page. 'You logged it. In market hand, in a biscuit tin, before it was a scandal.' From the donation box she lifts the camp's charger bank — 'the drive's own gear' — and sets it in Lek's arms as the exhibit that speaks first.",
        bubble="Kwang releases the flood drive's charger bank into Lek's keeping",
        after="The books have already said it; Kwang has already read them.",
        act=dict(
            give="Open the tin for Kwang and let the books speak for free",
            keep="Hold the tin's lid half-closed — the strip's books aren't a court of the soi's making",
            work="Put the tin to work as the exhibit table, columns open to the flood page",
        ),
    ),
    b=dict(
        objective="Give Je Fah the drive's own gear — the proof that was there all along.",
        clues=[
            "Je Fah's name won't be cleared by argument; it will be cleared by the flood drive's own gear, the charger bank Lek now holds, still labeled in the drive's marker pen.",
            "Je Fah is at the rank with the live about to start; the gear belongs in her hands before the ring light comes on.",
        ],
        line="Je Fah turns the charger bank over and reads the marker-pen label out loud, the whole soi leaning in. 'The drive's own gear. On my rack, next to the dress they say I bought.' She doesn't cry; she shelves it where the dress was, in plain sight, and the bench goes quiet in the good way.",
        bubble="Je Fah sets the drive's gear beside the dress, in plain sight",
        after="The gear already sits beside the dress; the live has already told it.",
        act=dict(
            give="Hand Je Fah the gear and let her tell it her own way",
            keep="Hold the gear back one more minute — proof is only proof when it's timed right",
            work="Put the gear to work as the live's first exhibit, ring light on, label out",
        ),
    ),
    c=dict(
        objective="When the last round is taken, stamp the donation where the whole soi can watch.",
        clues=[
            "When the night finishes its rounds, the dress needs one paper the soi can't rewrite — a stamped receipt, and the stamp-drawer keys are the only seal the strip has never sold.",
            "At the end of the night the ring light is the brightest thing at the rank; under it, the stamped receipt becomes a document instead of a rumor.",
        ],
        line="The receipt takes the stamp with a sound like a full stop. Je Fah holds it under the ring light until the comment section finds it, and the dress that came back goes out again — this time with a seal on its story.",
        bubble="The donation is stamped under the ring light",
        after="The stamped receipt already holds the light; the story is sealed.",
        act=dict(
            give="Stamp the receipt and give Je Fah the credit, seal and all",
            keep="Stamp the fair copy for the tin — the strip keeps its own record",
            work="Put the seal to work as the live's finale: stamped, held to the camera, sent",
        ),
    ),
    goal=dict(turn='fah_turn_6', reward='obj_mattress_ad',
        objective="Je Fah wants the truth aired on the live without softening it.",
        line="Je Fah holds the drive's gear to the camera and reads the marker-pen label without drama, the way you'd read a weather report. 'Not stock. Never stock.' The live's numbers climb, and for once the climbing isn't the point.",
        bubble="The live tells it plain, and the soi stays to listen",
    ),
)

Q['lvl_004'] = dict(
    other='char_je_fah', core_a='obj_word_notebook', core_b='obj_score_report',
    statement="The funeral stream at the wat froze before the hour, and the cousins abroad are watching a still phone. Find the song's owner so the stream can restart clean — name it through the market, then set it playing when the night finishes its rounds.",
    a=dict(
        objective="Name the song through someone who was there.",
        clues=[
            "The bot says the song belongs to someone, and a song that belongs to someone has a name in the market — the word notebook is where Lek keeps the words people bring him, song words included.",
            "Je Fah sold at the market before the soi had a livestream; if anyone can name a song by its first line, it is her, standing at the cart with the frozen phone.",
        ],
        line="Je Fah reads the notebook's song page and sings three notes under her breath. 'Phrae market, flood year, everybody's grandmother.' She reaches into the cart's tin and lifts the QR sign Pa Yong never uses — 'for the merit money, if the stream ever wakes' — and hooks it into Lek's bag herself.",
        bubble="Je Fah gives Lek the cart's QR sign for the merit money",
        after="The song is already named; the QR sign has already been given.",
        act=dict(
            give="Let Je Fah keep the notebook page — her grandmother is in that song too",
            keep="Hold the notebook back — song words are the one currency he doesn't spend",
            work="Put the notebook to work as the program: the song, its owner, its flood year, printed fair",
        ),
    ),
    b=dict(
        objective="Give Note the cart's QR sign so the merit money has somewhere to land.",
        clues=[
            "Note's stream needs the cousins' merit money to have a landing place — the cart's QR sign Lek carries is the only code on the strip the wat already trusts.",
            "Note is at the cart with the frozen phone and the quarter stick of incense; the sign belongs in his setup before the hour the astrologer set.",
        ],
        line="Note scans the sign, watches the test five-baht land in Pa Yong's tin, and makes the small sound he makes when a system finally behaves. 'The relatives can send now. The song just needs to not belong to a bot.' The sign stands propped against the phone like a tiny flag.",
        bubble="Note wires the cart's QR sign into the stream",
        after="The sign already stands in Note's setup; merit money is already landing.",
        act=dict(
            give="Let Note keep the sign — his district office of one runs on codes",
            keep="Hold the sign back — Pa Yong's code shouldn't live on a schoolboy's phone",
            work="Put the sign to work as the stream's collection plate, announced every chorus",
        ),
    ),
    c=dict(
        objective="When the last round is taken, set the phone playing under a paper that steadies it.",
        clues=[
            "When the night finishes its rounds, the restarted stream needs the phone held at exactly the angle the frozen one died at — a flat, stiff, laminated card is the only shim that won't slip, and the score report is the only laminated card Lek owns.",
            "At the end of the night the funeral gimbal surfaces from the cart's box, its motor still good; it is the mount the shimmed phone was always meant to sit in.",
        ],
        line="The score report slides into the gimbal's clamp as if the state had meant it that way all along — three points short, holding a funeral level. The song goes out under the incense's last quarter, and three time zones lean closer to their phones.",
        bubble="The stream runs again, the exam card holding it true",
        after="The stream is already running; the card already holds.",
        act=dict(
            give="Shim the stream with the card and tell nobody what it is",
            keep="Slip the card out after the song — the exam failure is still his, not the wat's",
            work="Put the card to work as the stream's standard mount — the state holding up a sending",
        ),
    ),
    goal=dict(turn='note_turn_7', reward='obj_coin_stack',
        objective="Note wants the stream restarted before the astrologer's hour.",
        line="The song, named and paid for, clears the bot's complaint mid-chorus, and Note watches the cousins' names fill the merit log from three time zones. He tucks the first five-baht receipt into his shoe, the way you'd keep a ticket stub.",
        bubble="The stream clears before the hour — merit money moves",
    ),
)

Q['lvl_005'] = dict(
    other='char_mae_tim', core_a='obj_biscuit_tin', core_b='obj_word_notebook',
    statement="The mattress company wants Lek's voice for a hundred more ads, but the appraiser from the tower never came, and Je Fah's contract sits unsigned. Set the books straight on the circle's shortfall, then put Lek's name where the deed of the voice can find it when the night finishes its rounds.",
    a=dict(
        objective="Show Mae Tim where the circle's envelope went short.",
        clues=[
            "Mae Tim's share circle is short one member's payout, and a shortfall is a thing the strip's books can find — the biscuit tin of ledgers has never once lost other people's baht.",
            "Mae Tim is on her own bench under the fan; the envelope with the crossed-out name is in her lap, and she is counting it the way clerks count what hurts.",
        ],
        line="Mae Tim reads the tin's columns by the fan's light and stops at the crossed-out name. 'There. He paid two weeks, then the heart took the rest.' From the folding table she lifts the letter that survived the drum — 'His, I think. The ink's nearly gone, but the fold knows him.' — and gives it into Lek's keeping.",
        bubble="Mae Tim gives Lek the washed letter from the drum",
        after="The shortfall is already found in the books; the letter is already given.",
        act=dict(
            give="Read the tin's columns aloud for Mae Tim and charge nothing",
            keep="Hold the tin back — the strip's books don't open on a broken heart",
            work="Put the tin to work as the circle's mirror: two weeks paid, two weeks owed, in her own sight",
        ),
    ),
    b=dict(
        objective="Give Je Fah the washed letter — the contract's missing witness.",
        clues=[
            "The appraiser never came because nobody could show her the voice had a paper trail; the washed letter Lek holds is the one document that was in the drum before the ads began.",
            "Je Fah is on the bench with the phone face-down between them; the letter is the proof she has been improvising around all night.",
        ],
        line="Je Fah smooths the washed letter flat on the bench, reads the blue ghosts, and goes very quiet. 'It's older than the app. Older than the tower, probably.' She slides it into the biscuit tin's thin top space, on top of the ledgers — a record, not a rumor — and nods once at the copy shop's side of the soi.",
        bubble="Je Fah shelves the washed letter in the tin, on top of the ledgers",
        after="The letter already rests on the ledgers; the record is already kept.",
        act=dict(
            give="Let Je Fah keep the letter with the ledgers, where records belong",
            keep="Take the letter back — a washed thing is still a person's, not a prop",
            work="Put the letter to work as the contract's first exhibit: older than the app, in writing",
        ),
    ),
    c=dict(
        objective="When the last round is taken, set Lek's name where the voice's deed can find it.",
        clues=[
            "When the night finishes its rounds, the deed of the voice needs Lek's name on paper first — and the word notebook is the paper that has carried his name for free all along.",
            "At the end of the night the deed in the rice bag comes off the folding table and into the open; it is the only paper at the laundromat heavy enough to hold a voice.",
        ],
        line="Lek writes his own name in the notebook — first time he has been the entry instead of the clerk — and lays the open page against the deed's soft corners. Je Fah witnesses with her market hand. A voice with a deed. The quiet name, finally in ink it chose.",
        bubble="Lek's name is written, witnessed, and set against the deed",
        after="The name is already written and witnessed; the page is already against the deed.",
        act=dict(
            give="Write the name and give the page away — let the contract carry it",
            keep="Write the name and keep the notebook — what is his stays where he can see it",
            work="Write the name as the wage it is: the deed's first line, in his own hand",
        ),
    ),
    goal=dict(turn='je_fah_turn_6', reward='obj_qr_sign',
        objective="Je Fah wants the hundred-recording deal put on paper before the company cools.",
        line="Je Fah dials with the ring light still glowing and reads the terms down the line, the crossed-out t's included, until the company's man stops interrupting. 'Per word,' she says, 'and his name on the contract.' The deal holds its first full minute.",
        bubble="The hundred-recording deal survives its first full minute",
    ),
)

Q['lvl_006'] = dict(
    other='char_je_fah', core_a='obj_word_notebook', core_b='obj_biscuit_tin',
    statement="Kwang's brand shoot on the last rai needs a name that sells without lying, and the mortar's owner must be paid before the frame closes. Get the campaign its honest name, then set the books against the footage when the night finishes its rounds.",
    a=dict(
        objective="Get the campaign a name that sells without lying.",
        clues=[
            "Kwang's 'Heritage Fusion' lies and Pa Yong's silence lies the other way; a name that sells without lying lives where the soi's words are actually kept — in Lek's word notebook.",
            "Je Fah has sold out a rack in nine minutes without ever lying twice; she is at the rai's edge, watching the frame and the buffalo with professional interest.",
        ],
        line="Je Fah reads the notebook's columns like a menu and taps one line. 'There. What the mortar does to the chili — that word. It's not fusion, it's patience, and patience is what they're actually buying.' She dips into the cart's cash and counts out a seller's fee into Lek's palm. 'For the word. Words that work get paid.'",
        bubble="Je Fah pays the word's fee from the cart's coin stack",
        after="The name is already chosen and already paid for.",
        act=dict(
            give="Let Je Fah take the word for free — the soi's words shouldn't have a toll",
            keep="Hold the notebook back — his words aren't a brand's raw material",
            work="Put the word to work at a market rate: paid, chosen, and spelled the soi's way",
        ),
    ),
    b=dict(
        objective="Give Kwang the word's fee to hold as Pa Yong's stake.",
        clues=[
            "Kwang can't pay Pa Yong until the brand's money lands, but the word's fee — the coin stack Lek holds — is money already in the frame, and holding it is the honestst thing the shoot can do.",
            "Kwang is at the rai waiting on the frame; the coins belong in her hands as the stake that says the mortar stays Pa Yong's.",
        ],
        line="Kwang closes her hand over the coin stack and exhales a week. 'A deposit with a witness. I can work with that.' She writes a receipt on the back of the call sheet — her own hand, her own name — and the receipt says the mortar stays Pa Yong's no matter what the brand decides.",
        bubble="Kwang holds the word's fee as the mortar's stake",
        after="The stake already sits in Kwang's fist with a receipt to match.",
        act=dict(
            give="Give Kwang the stake outright — the shoot needs it more than his pocket does",
            keep="Hold the coins back — a stake is only real if the staker keeps watching it",
            work="Put the stake to work as the contract's first line: mortar stays hers",
        ),
    ),
    c=dict(
        objective="When the last round is taken, set the strip's books against the footage.",
        clues=[
            "When the night finishes its rounds, the shoot's debts — the word, the stake, the hour — need to exist in the only ledger the soi audits: the biscuit tin of ledgers, in Lek's small hand.",
            "At the end of the night the brand's gimbal comes off the tripod, still warm; it is the witness that the footage and the books describe the same rai.",
        ],
        line="Lek enters the shoot in the tin — word, fee, stake, hour — each in its column, and sets the open ledger against the gimbal's black eye. Whatever the brand sends back from Seoul, the rai's copy of the night is already true, already witnessed, already sent.",
        bubble="The shoot enters the strip's books, witnessed by the lens",
        after="The entry already stands in the tin; the rai's copy is already sent.",
        act=dict(
            give="Enter the shoot in the books and give the brand a clean copy, free",
            keep="Enter the shoot and keep the original — copies are for Seoul, truth stays in the tin",
            work="Put the entry to work as the invoice's shadow: what the brand owes, written first",
        ),
    ),
    goal=dict(turn='kwang_turn_7', reward='obj_charger_bank',
        objective="Kwang wants the shot finished and sent before the brand call.",
        line="Kwang frames the last take — mortar, tarp, the buffalo refusing to care — and sends it with the honest name in the caption. Her phone, at five percent and holding, makes it onto the camp's charger bank with eleven seconds to spare. 'Arrived,' she says, to nobody, to the rai.",
        bubble="The shot sends with its honest name",
    ),
)

Q['lvl_007'] = dict(
    other='char_ko_naing', core_a='obj_stamp_keys', core_b='obj_word_notebook',
    statement="A camp worker's letter went through the drum and came out blue ghosts, and his name is spelled three ways across four cards. Certify one true spelling before the win's midnight charge — cut the paper fair, then set the name where the waiting jacket can carry it when the night finishes its rounds.",
    a=dict(
        objective="Get the three-spelling paper cut down to one certified name.",
        clues=[
            "The red-sealed paper fails because it answers to three names; one true spelling needs the shop's authority behind it — the stamp-drawer keys are the only seal on the strip that has never been rented.",
            "Ko Naing is at the machines with the red seal in his hands and rebar in his eyes; the paper is his, and he is the one who must say which spelling is the true one.",
        ],
        line="Lek unlocks the stamp drawer and sets out a fair copy sheet, and Ko Naing — slowly, the pen like a trowel — writes his own name once, the way his mother wrote it. The seal lands beside it. Then, lighter: he gives Lek the permit photo with the three old spellings. 'Copy it fair. Keep the new one.'",
        bubble="Ko Naing writes his name once, sealed — and gives Lek the permit photo",
        after="The name is already written once and sealed; the photo is already given.",
        act=dict(
            give="Certify the name for Ko Naing and charge nothing — the seal is the shop's free gift",
            keep="Hold the keys back — a seal is a responsibility, not a favor",
            work="Put the seal to work as the fair copy's wage: one true name, witnessed",
        ),
    ),
    b=dict(
        objective="Give Mae Tim the permit photo so the circle's records hold one name.",
        clues=[
            "Mae Tim's books and the camp's money cross every Sunday, and the circle's records fail on the same three spellings — the certified photo Lek holds is the paper that makes the accounts meet.",
            "Mae Tim is folding the camp's shirts at the win rank; the photo belongs in her keeping before the Sunday wash.",
        ],
        line="Mae Tim pins the photo above the folding table like a household god. 'One name. At last, one name in this shop.' Her column for the camp worker stops being three arguments and becomes a single line, and the single line, she says, is the whole difference between a debt and a record.",
        bubble="Mae Tim pins the certified photo above the folding table",
        after="The photo already hangs above the table; the accounts already meet.",
        act=dict(
            give="Let Mae Tim keep the photo — her shop is its natural home",
            keep="Hold the photo back — the camp's paper shouldn't hang in a laundry",
            work="Put the photo to work as the account's anchor: one line per week, no arguments",
        ),
    ),
    c=dict(
        objective="When the last round is taken, set the true spelling where the night can carry it.",
        clues=[
            "When the night finishes its rounds, the one true spelling must travel with the one person who rides the soi's whole length at midnight — the word notebook is where Lek writes the words the soi will need again.",
            "At the end of the night Bank's green jacket comes out of machine 3, warm and spinning; its deep pocket is the one place a name survives a rider's whole route.",
        ],
        line="Lek writes the one true spelling in the notebook, tears the strip fair, and sets it in the green jacket's chest pocket against the midnight route. The rider won't know what he carries. The name will arrive anyway — that, Lek thinks, is what a sending is.",
        bubble="The true spelling rides the jacket's pocket the length of the soi",
        after="The spelling already rides; the jacket is already warm.",
        act=dict(
            give="Send the name for free and tell no one it travels",
            keep="Keep the name in the notebook — some sendings are safer unsent",
            work="Put the name to work as the night's errand: one spelling, the whole route",
        ),
    ),
    goal=dict(turn='mae_turn_8', reward='obj_vest_orange',
        objective="Mae Tim wants the camp's accounts settled before the Sunday wash.",
        line="Mae Tim finishes the last fold, locks the back gate, and hangs the orange market vest on its peg with the certified photo folded into its pocket — Sunday's circle order, already in order. 'One name,' she tells the gate. 'We can work with one name.'",
        bubble="The Sunday accounts stand on a single line",
    ),
)

Q['lvl_008'] = dict(
    other='char_bank', core_a='obj_score_report', core_b='obj_stamp_keys',
    statement="The share circle is short one member's two weeks, and Mae Tim must decide before Sunday: strike the name or bridge the gap. Prove how long the stall has really been dark — put a number the bench can't argue with on it, then certify the bridge when the night finishes its rounds.",
    a=dict(
        objective="Get a number on how long the member's stall has been dark.",
        clues=[
            "The bench argues in gossip, but a dark stall has a countable shape — the score report is the paper that says a number is a number even when the number is short, and Bank is the one who counts dark hours for a living.",
            "Bank charges at the machines at midnight and knows the member's route; he is the one who can say to the hour when the stall went quiet.",
        ],
        line="Bank looks at the score report's three-points-short and laughs once, without bitterness. 'The state can't add either.' His app ledger says the member's stall went dark exactly fourteen days — two weeks, to the hour. From his delivery bag he pulls the ad sheet the daughter's phone was playing when it happened, smoothed flat like evidence. 'Kept it. Didn't know why.'",
        bubble="Bank gives Lek the ad sheet kept from the dark stall",
        after="The count is already made — fourteen days, to the hour.",
        act=dict(
            give="Take Bank's count for the circle and charge the bench nothing",
            keep="Hold the report back — the state's arithmetic is a poor witness for a broken stall",
            work="Put the count to work as the circle's mirror: two weeks, measured, not mourned",
        ),
    ),
    b=dict(
        objective="Give Mae Tim the ad sheet — the two weeks, in paper.",
        clues=[
            "Mae Tim can't take gossip to the circle, but she can take the paper the daughter's phone was playing when the stall went dark — the ad sheet is the two weeks in a form the bench will recognize.",
            "Mae Tim is at the counter with the envelope under it; the sheet belongs on the counter, in the open, before Sunday.",
        ],
        line="Mae Tim lays the ad sheet on the counter beside the envelope and looks at it for a long time. 'Nine hundred baht a mattress, and the circle couldn't hold one wheel for a fortnight.' She doesn't strike the name. She writes BRIDGE across the envelope's corner, the way she'd chalk a machine: OUT OF ORDER, being fixed.",
        bubble="Mae Tim marks the envelope BRIDGE instead of striking the name",
        after="The envelope already says BRIDGE; the name already stays.",
        act=dict(
            give="Give Mae Tim the sheet and let her decide alone, the way she's always decided",
            keep="Hold the sheet back — evidence isn't the same as mercy",
            work="Put the sheet to work as the bridge's foundation: two weeks, witnessed, entered",
        ),
    ),
    c=dict(
        objective="When the last round is taken, certify the bridge where the circle trades on Sundays.",
        clues=[
            "When the night finishes its rounds, the BRIDGE needs one paper the whole circle will honor — a stamped note, and the stamp-drawer keys are the seal that has never once bounced.",
            "At the end of the night the QR sign comes out from the counter at the car-park market, where the circle's order is quietly confirmed between stalls; it is where a certified bridge must stand.",
        ],
        line="Lek stamps the bridge note — fee, fortnight, name uncrossed — and Mae Tim sets it against the market's QR sign where the circle will see it first on Sunday. 'A bridge with a seal on it,' she says. 'That's not charity. That's engineering.'",
        bubble="The bridge is stamped and set where the circle trades",
        after="The bridge note already stands; Sunday already has its answer.",
        act=dict(
            give="Stamp the bridge and give the circle the note, no copies kept",
            keep="Stamp it and keep the fair copy — the shop audits what it seals",
            work="Put the seal to work as the bridge's toll: honored Sunday, paid fortnightly",
        ),
    ),
    goal=dict(turn='mae_turn_7', reward='obj_coin_stack',
        objective="Mae Tim wants the vendor told before Sunday — walk with me or don't.",
        line="Mae Tim walks to the cart with the stamped note in her apron pocket, and the vendor reads it twice under the awning. The circle's money moves — not all of it, but the part that keeps a name on the list, which is the part the list is for.",
        bubble="The vendor keeps her name — the bridge holds",
    ),
)

Q['lvl_009'] = dict(
    other='char_note', core_a='obj_biscuit_tin', core_b='obj_stamp_keys',
    statement="The blackout took the soi at nine, and every phone on the strip is draining toward the one inverter. When the light comes back, someone must hold the shophouse deed through the dark and paper the inverter's debt — keep the books by flashlight, then settle the note when the night finishes its rounds.",
    a=dict(
        objective="Get the shophouse deed into safe hands through the dark.",
        clues=[
            "The blackout has the grandmother's deed alone in a dark shophouse, and the books say whose keeping is safest — the biscuit tin of ledgers has guarded other people's paper through worse than a dark hour.",
            "Note administers the strip's phones from his stool; the deed's safety is his district, and he is the one waiting to know where it sleeps tonight.",
        ],
        line="By flashlight Note reads the tin's first page — three vendors, nine years, no losses — like a certificate. 'Okay,' he says, in the tone of a man granting a license. He brings the deed bag down from the shophouse himself, wrapped in the cloth his grandmother uses for the good glasses, and lays it in the tin's thin top space. 'Now it's guarded by professionals.'",
        bubble="Note lays the shophouse deed inside the biscuit tin",
        after="The deed already sleeps in the tin; the professionals are on duty.",
        act=dict(
            give="Guard the deed for free — the lunch hour is theirs, the dark hour too",
            keep="Hold the tin closed — a deed isn't a ledger entry, and the dark isn't a clerk",
            work="Put the tin to work as the soi's night safe, rates on the house",
        ),
    ),
    b=dict(
        objective="Give Bank the deed bag to hold against the inverter's loan.",
        clues=[
            "The inverter owner will run the cable all night for a paper he can see — the deed bag is the only paper on the strip with a roof's weight behind it, and Bank is the one who vouched for Lek to the inverter man.",
            "Bank is at the inverter with nineteen percent and sixty meals in his legs; the bag belongs in his keeping as the night's collateral.",
        ],
        line="Bank takes the deed bag the way he'd take a sleeping baby off a bike seat — both arms, no jokes. 'The man's running his cable on this.' He sets it where the inverter's light can fall on it all night, the roof of a shophouse glowing faintly in the blackout, keeping everyone's phones alive.",
        bubble="Bank holds the deed bag as the night's collateral",
        after="The bag already sits in the inverter's light; the cable is already paid.",
        act=dict(
            give="Let Bank hold the deed — a rider's two arms are the soi's safest safe",
            keep="Hold the deed back — a grandmother's roof shouldn't collateralize a battery",
            work="Put the deed to work as the night's currency: cable now, debt papered at dawn",
        ),
    ),
    c=dict(
        objective="When the last round is taken, paper the inverter's debt against the soi's coins.",
        clues=[
            "When the night finishes its rounds, the inverter's fuel must be paid in a note the soi will honor — the stamp-drawer keys make the note a debt instead of a favor, and the strip has never once defaulted on a stamped note.",
            "At the end of the night the stack of ten-baht coins surfaces from the inverter's tin, counted twice by flashlight; it is the pile the stamped note must match, coin for coin.",
        ],
        line="The note takes the stamp: FUEL, ONE NIGHT, COINS COUNTED. Lek lays it against the flashlight-counted stack and the inverter man nods the nod of a man whose ledger finally balances. The soi's power was always going to be a sending too — now it has paperwork.",
        bubble="The inverter's debt is stamped against the coin stack",
        after="The note already lies against the coins; the debt is already real.",
        act=dict(
            give="Paper the debt and give the note away — some nights the shop pays in authority",
            keep="Stamp it and keep the ledger line — fuel debts have a way of returning",
            work="Put the note to work as the blackout's invoice: power had a price, price had a paper",
        ),
    ),
    goal=dict(turn='bank_turn_3', reward='obj_phone_mount',
        objective="Bank wants the soi's phones on the one inverter before the batteries die.",
        line="Bank walks the strip with his phone held up like a lantern, herding the last ten percent of six households onto the inverter's cable, and the group's map fills in green house by house. 'One battery,' he says. 'The whole soi, one battery.' His own phone, at nineteen and falling, goes on the mount last.",
        bubble="The soi's phones migrate — one inverter holds the night",
    ),
)

Q['lvl_010'] = dict(
    other='char_mae_tim', core_a='obj_score_report', core_b='obj_word_notebook',
    statement="The change machine trusts only the app, and the auntie's cash is folded in a handkerchief. Get the machine a paper it will believe — give Mae Tim the state's number to vouch with, then write the queue an order it can read when the night finishes its rounds.",
    a=dict(
        objective="Give Mae Tim a paper the machine might trust.",
        clues=[
            "The machine turns away the handkerchief cash because paper it can't read might as well be blank; the one paper on the strip the machine has never rejected is the state's own — the laminated score report, three points short and unmistakably official.",
            "Mae Tim runs the machines and the machine knows her; she is the one at the change slot holding the handkerchief like a flag of surrender.",
        ],
        line="Mae Tim holds the score report to the machine's scanner half as a joke, and the machine — after its long electronic think — accepts the state's paper as a reference. 'Well,' she says. 'Well.' From the lost-property hook she takes the green rider jacket Bank left at closing and folds it over Lek's arm. 'Its name tag did this once before. Take both.'",
        bubble="Mae Tim releases the green jacket and the state's paper",
        after="The machine has already seen the state paper; the jacket is already given.",
        act=dict(
            give="Give Mae Tim the state paper for the machine and ask nothing",
            keep="Hold the report back — the exam's failure is his, not the auntie's",
            work="Put the report to work as the machine's reference: official, laminated, accepted",
        ),
    ),
    b=dict(
        objective="Give Note the green jacket — the name tag the machine remembers.",
        clues=[
            "Note's workaround needs an account the machine has already blessed, and the green jacket's name tag is stitched to exactly such an account; the jacket Lek carries is the key Note's district office has been missing.",
            "Note is at the change machine with his stool and his understanding; the jacket belongs in his setup before the queue gives up.",
        ],
        line="Note reads the name tag, confirms the account with two taps and one held breath, and grins at the machine the way you'd grin at a buffalo that finally moved. 'The machine and I have an understanding,' he announces to the queue, putting the jacket on the back of his stool like a magistrate's robe. 'Now it has a uniform.'",
        bubble="Note installs the jacket's name tag as the machine's trusted account",
        after="The name tag already speaks for the machine; the robe is already hung.",
        act=dict(
            give="Let Note keep the jacket — every district office needs a uniform",
            keep="Hold the jacket for Bank — a rider's shirt isn't a machine part",
            work="Put the name tag to work as the workaround's seal: recognized, stitched, official",
        ),
    ),
    c=dict(
        objective="When the last round is taken, write the queue an order it can actually read.",
        clues=[
            "When the night finishes its rounds, the queue behind the auntie needs an order written in words a frightened queue can follow — the word notebook has the soi's clearest hand, and the order must exist in words, not in the app's dialect.",
            "At the end of the night the chalk board by the change machine comes down from its nail for the last rewrite of the night; it is the one surface the whole queue can read at once.",
        ],
        line="Lek writes the order fair — camp worker first, auntie second, the rest by need, not by noise — and copies it large on the queue board. The queue, which has been a rumor, becomes a line. The auntie's handkerchief goes into the machine's tray, and the machine, for once, takes the soi's word for it.",
        bubble="The order is written on the queue board — the line holds",
        after="The board already carries the order; the line already holds.",
        act=dict(
            give="Write the order and give it to the queue, unsigned",
            keep="Write it in the notebook and keep the original — copies for the board",
            work="Put the order to work as the night's wage: words that keep a line",
        ),
    ),
    goal=dict(turn='note_turn_8', reward='obj_stamp_keys',
        objective="Note wants the auntie's cash accepted before the queue turns.",
        line="The machine, robed and reasoned with, takes the handkerchief's first folded note and returns the correct change in coins, which is the sound the whole queue has been waiting for. Note logs the transaction with the gravity of a birth certificate. 'It trusts us now,' he says. 'Machines are like grandmothers.'",
        bubble="The machine takes the cash — the queue relaxes",
    ),
)

Q['lvl_011'] = dict(
    other='char_bank', core_a='obj_score_report', core_b='obj_stamp_keys',
    statement="Machine seven eats coins, and the repairman quoted Mae Tim almost exactly what the circle paid out. Prove the fault before the Sunday wash — put the state's arithmetic on the cycle, then press the evidence where the repairman must sign when the night finishes its rounds.",
    a=dict(
        objective="Get the machine's fault counted in numbers that can't be argued with.",
        clues=[
            "The repairman says 'almost exactly' is a coincidence, but a coincidence is only a number that hasn't been counted properly — the score report is the paper that says arithmetic is arithmetic, and it has been counting three points for years.",
            "Bank timed the machine's cycle with his phone the last time it broke; he is the one at the rai with the stopwatch memory and the nineteen-percent battery.",
        ],
        line="Bank lays the score report on the machine's lid and recites the cycle times from memory, each one short by the same swallowed second. 'The state says three points short is still arithmetic. This machine's arithmetic eats forty baht a week.' Mae Tim, convinced at last, unhooks her QR sign from the good machine. 'Then the bench pays by code till it's fixed. Carry it where it'll do good.'",
        bubble="Mae Tim gives Lek the QR sign — the bench pays by code now",
        after="The fault is already counted; the sign is already given.",
        act=dict(
            give="Count the fault for Mae Tim for free — the lunch hour is hers",
            keep="Hold the report back — the state's paper shouldn't vouch for a machine",
            work="Put the arithmetic to work as the circle's shield: counted, recited, undeniable",
        ),
    ),
    b=dict(
        objective="Return the QR sign to Mae Tim — wired to the good machine.",
        clues=[
            "The bench's code-payments must land in the circle's own account, and the QR sign is hers — Mae Tim is the one who must hold it, wired to the one machine that has never eaten a coin.",
            "Mae Tim is at the rai deciding the Sunday wash; the sign belongs in her hands before the repairman comes.",
        ],
        line="Mae Tim takes the sign, wires it to machine three with Bank's help and Lek's witness, and the bench's first coded payment lands with a chime the whole rai hears. 'There,' she says. 'The machine that eats coins can watch the machine that doesn't, and be ashamed.'",
        bubble="Mae Tim wires the QR sign to the honest machine",
        after="The sign already rings on the honest machine; the bench pays by code.",
        act=dict(
            give="Return the sign and let Mae Tim run the bench her way",
            keep="Hold the sign back — the circle's money shouldn't chime in public",
            work="Put the sign to work as the boycott's till: every chime a verdict",
        ),
    ),
    c=dict(
        objective="When the last round is taken, press the evidence where the repairman must sign.",
        clues=[
            "When the night finishes its rounds, the repairman's quote must meet the counted cycle times under a seal he can't walk away from — the stamp-drawer keys certify the evidence, and stamped evidence on the strip is a debt he owes an answer to.",
            "At the end of the night the granite mortar stands at the field's edge where the repairman's truck parks; it is the only weight on the rai that can hold a paper down in any weather.",
        ],
        line="The certified times go under the registrar's seal, and the page goes under the granite mortar where the repairman's truck must park — evidence with a roof of stone. 'Let him sign under that,' Mae Tim says. 'Men sign more honestly under things they can't lift.'",
        bubble="The evidence is stamped and stoned at the repairman's parking place",
        after="The page already holds its stone; the repairman already knows.",
        act=dict(
            give="Press the evidence and give Mae Tim the win, unsigned",
            keep="Stamp it and keep the copy — the shop keeps the paper that moves men",
            work="Put the evidence to work as the quote's shadow: stamped, stoned, owing",
        ),
    ),
    goal=dict(turn='mae_turn_7', reward='obj_vest_orange',
        objective="Mae Tim wants the Sunday-wash decision made before six.",
        line="Mae Tim makes the decision out loud, to the machine itself: 'Machine seven rests. Machine three works. The circle pays by code.' The Sunday wash has its shape, and the rai — which has been holding its breath across two episodes — finally exhales.",
        bubble="The Sunday wash is decided — machine three carries it",
    ),
)

Q['lvl_012'] = dict(
    other='char_mae_tim', core_a='obj_score_report', core_b='obj_biscuit_tin',
    statement="The agent's map and the deed don't match, and the surveyor's pegs multiply every morning. Give the mismatch a witness the soi trusts — set Mae Tim's eye on the numbers, then enter the last rai's copy in the strip's books when the night finishes its rounds.",
    a=dict(
        objective="Get Mae Tim's eye on the map that doesn't match the deed.",
        clues=[
            "Kwang's map and the deed disagree, and a disagreement between numbers is decided by the eye that has kept the strip's money straight for nine years — the score report is the paper that says Lek counts honestly even when the counting costs him.",
            "Mae Tim reads labels the way surveyors read theodolites; she is the one at the rai who can look at the agent's map and say which line is lying.",
        ],
        line="Mae Tim reads the map against the deed twice, thumbnail on each peg mark. 'The pegs are on the wrong side of the khlong. That's not a survey, that's a prediction.' From her basket she lifts the letter the drum once washed — the district's old notice, half an address, kept for the paper — 'You'll want something the agent's never seen. Everyone's seen this district's letters except the district.'",
        bubble="Mae Tim gives Lek the washed district letter",
        after="The mismatch is already witnessed; the letter is already given.",
        act=dict(
            give="Show Mae Tim the map for free — her eye is the soi's, not his",
            keep="Hold the report back — the state's paper is no match for a khlong",
            work="Put her reading to work as the mismatch's wage: witnessed, thumbnailed, said aloud",
        ),
    ),
    b=dict(
        objective="Give Kwang the washed letter — the district paper the agent never saw.",
        clues=[
            "Kwang's case against the pegs needs one document the agent can't have pre-read, and the washed district letter — blue ghosts, half an address, kept through the drum — is the only district paper on the strip nobody has used yet.",
            "Kwang is at the rai with the deed in her phone case; the letter belongs in her hand before the walk out past the flooded khlong.",
        ],
        line="Kwang reads the washed letter against the morning light, the blue ghosts yielding their half-address. 'The district wrote to this rai once and never followed up. That's the whole scandal in one sentence.' She sleeves it with the deed, official beside ruined, and the plot stops being a product and starts being a place.",
        bubble="Kwang sleeves the washed letter with the deed",
        after="The letter already rides with the deed; the plot is already a place.",
        act=dict(
            give="Give Kwang the letter outright — the last rai needs its clerk",
            keep="Hold the letter back — district paper belongs to the district, even ruined",
            work="Put the letter to work as the case's hinge: the district's own silence, in writing",
        ),
    ),
    c=dict(
        objective="When the last round is taken, enter the last rai's copy in the strip's books.",
        clues=[
            "When the night finishes its rounds, the mismatch must exist somewhere the pegs can't multiply — the biscuit tin of ledgers is the one record on the strip that has outlived every map ever drawn of it.",
            "At the end of the night the charger bank comes off the dying phone, full; it is the power that lets the deed's photograph travel with the entry, proof and record leaving together.",
        ],
        line="Lek enters the rai in the tin — pegs on the wrong side, khlong true, letter witnessed — and pins the deed's photograph to the page. The charger bank, full, goes back into Kwang's bag for the walk out. Whatever the agent draws tomorrow, the strip's copy of the last rai is already true, already kept, already sent ahead.",
        bubble="The last rai enters the strip's books, photograph pinned",
        after="The entry already stands; the photograph already travels.",
        act=dict(
            give="Enter the rai for free — the books belong to the soi that feeds them",
            keep="Enter it and keep the original page — copies are for clerks, truth keeps to the tin",
            work="Put the entry to work as the rai's title deed of record: kept, pinned, sent",
        ),
    ),
    goal=dict(turn='kwang_turn_6', reward='obj_ring_light',
        objective="Kwang wants the mismatch documented before the agent redraws the map.",
        line="Kwang photographs the pegs from the khlong's true side, the washed letter's half-address in the frame's corner, and sends it to the one colleague who still answers. 'Wrong side of the water,' she captions it. 'As usual.' The phone survives on the charger bank just long enough.",
        bubble="The mismatch is photographed from the true side",
    ),
)

Q['lvl_013'] = dict(
    other='char_ko_naing', core_a='obj_stamp_keys', core_b='obj_score_report',
    statement="Kwang's shoot at the camp gate needs the camp's trust before the brand call, and the camp can't read the papers the brand sends. Certify the camp's copies fair — put the shop's seal on the camp's word, then stand the state's number beside the rider's jacket when the night finishes its rounds.",
    a=dict(
        objective="Get the camp's work-permit copies certified fair.",
        clues=[
            "The camp nods at Kwang like a clock in another time zone because her papers say nothing they can verify; the one thing both camps and brands believe is the shop's seal — the stamp-drawer keys certify copies fair on the whole strip.",
            "Ko Naing is the camp's clock at the gate; his copies are the ones the broker 'loses' every month, and his are the hands the seal is for.",
        ],
        line="Lek certifies Ko Naing's copies — permit, card, the one with three spellings now corrected — each seal landing like a small argument won. Ko Naing holds them like new tools and, after a moment's calculation, unplugs the camp's charger bank from the gate's one socket. 'For the cameras. The brand's phone is at five percent. Even a clock can be hospitable.'",
        bubble="Ko Naing lends the camp's charger bank for the shoot",
        after="The copies are already sealed; the charger bank is already lent.",
        act=dict(
            give="Certify the copies for free — the seal's best use is the powerless",
            keep="Hold the keys back — the shop's seal isn't the camp's passport",
            work="Put the seal to work as the gate's translator: stamped, fair, readable both ways",
        ),
    ),
    b=dict(
        objective="Give Kwang the charger bank — the camp's hospitality, in hardware.",
        clues=[
            "Kwang's frame is waiting on one thing the brand can't buy back from the camp: permission, and permission on the soi arrives as a loaned thing — the charger bank is the camp's word in a form the camera understands.",
            "Kwang is at the hoarding with the caption still unwritten; the bank belongs in her setup before the light goes.",
        ],
        line="Kwang plugs into the camp's bank and looks at Ko Naing across the frame with the respect of two professionals who have finally found a shared voltage. 'Her mother's mortar,' she says, typing the caption at last, 'and the gate's own power.' The frame closes. The soi's version of the story is the one in focus.",
        bubble="Kwang's frame runs on the camp's own power",
        after="The bank already hums in Kwang's setup; the caption already says it.",
        act=dict(
            give="Give Kwang the bank outright — a loan the soi can afford",
            keep="Hold the bank back — the camp's one socket owes the camp first",
            work="Put the bank to work as the shoot's sponsor: powered by the gate",
        ),
    ),
    c=dict(
        objective="When the last round is taken, stand the state's number beside the rider's jacket.",
        clues=[
            "When the night finishes its rounds, the shot's last witness must be a number no brand can brandish — the score report is the state's own arithmetic, three points short and therefore beyond buying, and it stands for every rider the frame can't hold.",
            "At the end of the night the green jacket comes off the cart's hook into the last light; beside it, the state's number becomes the caption the brand will never print and the soi will never forget.",
        ],
        line="The green jacket hangs in the last light, and Lek sets the laminated number against it like a second name tag — three points short, honestly kept, riding the soi's whole route every night. Kwang photographs it without being asked. Some captions you don't send to Seoul; you send them home.",
        bubble="The state's number stands beside the rider's jacket",
        after="The number already stands; the photograph is already home.",
        act=dict(
            give="Stand the number for the riders and give the photograph to the soi",
            keep="Keep the report after the shot — the state's failure is still his own",
            work="Put the number to work as the frame's quietest witness: short, and standing",
        ),
    ),
    goal=dict(turn='kwang_turn_8', reward='obj_gimbal',
        objective="Kwang wants the page sent before the brand call.",
        line="Kwang sends the page — mortar, tarp, the gate's power in the corner of the frame — and the gimbal, its job done, goes still in her hand like a tool at rest. 'Her mother's mortar,' she says again, quieter. Somewhere above the twelfth floor, a phone receives the soi's version and does not reply.",
        bubble="The page sends — the soi's version of the story",
    ),
)

Q['lvl_014'] = dict(
    other='char_ko_naing', core_a='obj_word_notebook', core_b='obj_stamp_keys',
    statement="The machine at the laundromat takes only what it can print, and the auntie's province is missing from her app. Find the machine a printed word it will accept — give Ko Naing's paper a second reading, then certify the province when the night finishes its rounds.",
    a=dict(
        objective="Find the machine a printed word it will accept.",
        clues=[
            "The machine trusts letters it can print, and the only print on the strip that isn't the app's dialect is Lek's own — the word notebook is full of words in a hand the machine's maker never licensed.",
            "Ko Naing was handed a printed sheet at the gate and keeps every paper he's ever been given; he is in the queue with the camp's paperwork, the one man who knows what print means to the powerless.",
        ],
        line="Ko Naing unrolls the sheet he's carried since the camp — the ad printout the broker wrapped his copy in, the only printed word he owns — and reads it aloud for the machine's benefit: 'It says the foam is firm. The machine should know the feeling.' The queue laughs once, kindly, and the printout passes from his hands to Lek's as evidence of print.",
        bubble="Ko Naing gives Lek the camp's only printed sheet",
        after="The print is already found; the sheet is already given.",
        act=dict(
            give="Take Ko Naing's print for the machine and owe him a reading in return",
            keep="Hold the notebook back — his words aren't machine feed",
            work="Put the printed word to work as the queue's key: one word the machine can't refuse",
        ),
    ),
    b=dict(
        objective="Give Note the printed sheet — the machine's first accepted word.",
        clues=[
            "Note's workaround needs a printed word to teach the machine with, and the ad printout is the only paper in the queue the machine has ever half-accepted; the sheet belongs in Note's district office before the auntie's turn comes.",
            "Note is at the machine with his stool, waiting on one printable thing; the sheet is the word his understanding with the machine has been missing.",
        ],
        line="Note feeds the sheet's edge to the machine's reader and watches it accept the printed line with the stunned joy of a boy who's taught a buffalo a trick. 'It knows this word,' he breathes. 'The whole soi knows this word.' The printout goes up on the machine like a tariff board, the first document the machine and the queue have ever shared.",
        bubble="Note hangs the printout on the machine — the first shared document",
        after="The printout already hangs; the machine already knows the word.",
        act=dict(
            give="Let Note keep the sheet — a district office needs its statutes",
            keep="Hold the sheet back — the broker's wrapping paper is still a camp man's property",
            work="Put the printout to work as the machine's curriculum: word one of the treaty",
        ),
    ),
    c=dict(
        objective="When the last round is taken, certify the auntie's province where the machine can read it.",
        clues=[
            "When the night finishes its rounds, the auntie's missing province needs one paper with a seal on it — the stamp-drawer keys certify the copy, and a stamped province is a province the machine's maker can't argue with.",
            "At the end of the night the permit photo comes off the auntie's folder, its province field legible at last; it is the photograph the stamped copy must match, line for line.",
        ],
        line="The certified copy takes the seal — PROVINCE: THIS ONE, WITNESSED — and the machine, shown the stamped line beside the permit photo, finds the province it pretended not to know. The auntie's handkerchief opens like a flower. Change comes out. Nobody applauds; the queue just moves, which is the soi's standing ovation.",
        bubble="The province is certified — the machine pays out",
        after="The seal already holds; the handkerchief is already open.",
        act=dict(
            give="Certify the province and give the copy to the auntie, seal and all",
            keep="Stamp it and keep the fair copy — the shop audits what it seals",
            work="Put the seal to work as the machine's lesson: provinces exist where seals say they do",
        ),
    ),
    goal=dict(turn='note_turn_5', objective="Note wants the machine to know the auntie's province before her turn.",
        reward='obj_qr_sign',
        line="Note reads the province field to the machine in the slow official voice he saves for ceremonies, and the machine — out of respect, or defeat — files it under KNOWN. 'There,' he tells the auntie, with the satisfied nod of a magistrate. 'You're from here. The machine has been notified.'",
        bubble="The machine files the auntie under KNOWN",
    ),
)

Q['lvl_015'] = dict(
    other='char_kwang', core_a='obj_stamp_keys', core_b='obj_word_notebook',
    statement="The resident from 1208 is asking whether Je Fah's returned dress was a donation or stock, and the soi is waiting for the answer. Witness the donation in a paper the soi believes — put the shop's seal on what Kwang saw, then write the soi's verdict where the last rai can hold it when the night finishes its rounds.",
    a=dict(
        objective="Get Kwang's witness sealed where the soi can believe it.",
        clues=[
            "Kwang saw the wat's donation bag and the dress inside it, but the soi believes one paper only — a stamped witness note, and the stamp-drawer keys are the seal that has never once been on the wrong side of a story.",
            "Kwang is at the soi mouth with the question pointed at her like a camera; her witness is the one the resident will actually read.",
        ],
        line="Kwang dictates her witness in the flat careful English she uses for contracts: bag, wat mark, dress, no money. The seal lands and the note stops being a rumor with good posture. From the notice pole she unhooks the flood drive's old QR sign — 'the drive's own tag. It's been dead up there since the water went down. Give it back to the story.'",
        bubble="Kwang seals her witness and gives Lek the flood drive's QR sign",
        after="The witness is already sealed; the sign is already given.",
        act=dict(
            give="Seal Kwang's witness for free — the truth shouldn't have a filing fee",
            keep="Hold the keys back — the shop's seal isn't the tower's camera",
            work="Put the seal to work as the witness's wage: stamped, flat, contract-English",
        ),
    ),
    b=dict(
        objective="Give Je Fah the drive's QR sign — the donation's own tag.",
        clues=[
            "Je Fah's name clears when the donation's own artifact stands beside the dress — the QR sign is the tag the flood drive nailed up, the one physical object that says where the dress actually came from.",
            "Je Fah is at the rai's edge with the live dark and the dress folded; the sign belongs in her hands before the resident finishes her circuit.",
        ],
        line="Je Fah holds the dead QR sign like a relic and reads its faded drive-mark to the resident from ten meters, voice level, no performance. 'It came from the water,' she says. 'I just hung it where the water couldn't reach.' The resident nods once — the nod of a woman updating a file — and the soi, disappointed by the lack of scandal, files it under TRUE.",
        bubble="Je Fah holds the drive's tag beside the dress",
        after="The tag already stands beside the dress; the file already says TRUE.",
        act=dict(
            give="Give Je Fah the tag and let her tell it without a script",
            keep="Hold the sign back — a dead drive's tag is evidence, not a prop",
            work="Put the tag to work as the live's last frame: provenance, photographed",
        ),
    ),
    c=dict(
        objective="When the last round is taken, write the soi's verdict where the last rai can hold it.",
        clues=[
            "When the night finishes its rounds, the soi's verdict needs to exist in words that outlive the gossip — the word notebook is where the strip's words are kept, and this verdict is a word the soi will need again.",
            "At the end of the night the deed in the rice bag comes off the marker where the rai keeps its undecided things; it is the weight the written verdict rests under, held by the soi itself.",
        ],
        line="Lek writes the verdict in the notebook's small hand — DONATION, WITNESSED, SEALED — and lays the page on the marker under the deed bag's soft weight. The last rai holds both, the decided and the undecided, and the night that began with a question ends with a word the soi can build on.",
        bubble="The verdict is written and held by the last rai",
        after="The verdict already holds; the rai has it.",
        act=dict(
            give="Write the verdict and give it to the soi, unsigned and unread aloud",
            keep="Write it and keep the page — the notebook keeps what the soi can't hold",
            work="Put the verdict to work as the strip's precedent: written, weighed, sent on",
        ),
    ),
    goal=dict(turn='je_fah_turn_6', reward='obj_mattress_ad',
        objective="Je Fah wants the live to feel like hers again before it starts.",
        line="Je Fah starts the live late, without the entrance music, and holds the dead QR sign to the ring light until the comments stop performing and start remembering — the flood, the water, the dresses. 'There,' she says, when the numbers are honest. 'That's the room I wanted.'",
        bubble="The live fills with the flood year, honestly",
    ),
)

Q['lvl_016'] = dict(
    other='char_ko_naing', core_a='obj_score_report', core_b='obj_word_notebook',
    statement="The app wants a form saying the voice is Je Fah's, and the camp gate is where the sending is counted. Get the form a number the tower can't argue with — put the state's arithmetic on the voice, then grind out the new ad's words when the night finishes its rounds.",
    a=dict(
        objective="Give Je Fah's form a number the tower can't argue with.",
        clues=[
            "The app wants a form saying the voice is hers, and a form the tower respects needs one thing the tower still half-believes in — the state's own arithmetic; the score report is the only state paper Lek owns, and three points short is still a number.",
            "Ko Naing has filled every form the tower ever sent the camp and watched each one vanish; he is at the gate with the tea glass, the one man who knows which numbers survive the climb.",
        ],
        line="Ko Naing holds the score report at arm's length the way he holds blueprints — respectfully, professionally. 'Three points. The state wrote it down and it became true forever. That is the only magic I know.' He counts out the camp's coin stack — the tea-stall change from four wages — and presses it on Lek. 'For the recording. The broker's glass is bought already. Let the voice be bought by friends.'",
        bubble="Ko Naing stakes the camp's coins on the voice",
        after="The number is already on the form; the coins are already staked.",
        act=dict(
            give="Show Ko Naing the state paper for free — the camp's forms cost too much already",
            keep="Hold the report back — the exam's arithmetic is no passport for a voice",
            work="Put the number to work as the form's foundation: state-true, tower-readable",
        ),
    ),
    b=dict(
        objective="Give Je Fah the camp's stake — the voice, bought by friends.",
        clues=[
            "The new ad records tonight or not at all, and a recording the tower can't dismiss needs a buyer the tower can't buy — the coin stack is the camp's wages, staked on the voice, and friends' money is the only money the tower can't audit.",
            "Je Fah is at the tea stall with her phone held out like a warrant; the stake belongs in her hand before the broker's stall closes.",
        ],
        line="Je Fah closes her hand over the camp's coins and goes quiet in a way the soi has never once seen. 'The camp bought my ad,' she says finally. 'Read that line back to me.' Ko Naing, who cannot read it, nods as if he can, and the tea-stall radio, as if in agreement, plays the mattress ad in a voice that is almost Lek's.",
        bubble="Je Fah holds the camp's stake on the new ad",
        after="The stake already sits in Je Fah's fist; the line is already said.",
        act=dict(
            give="Give Je Fah the coins outright — a voice bought by friends is hers at last",
            keep="Hold the stake back — four wages are four rooms, not a marketing budget",
            work="Put the stake to work as the ad's first credit: the camp, billed as itself",
        ),
    ),
    c=dict(
        objective="When the last round is taken, grind out the new ad's words at the gate's own rhythm.",
        clues=[
            "When the night finishes its rounds, the new ad needs words that carry the voice and the stake in one breath — the word notebook is where Lek's working words live, and tonight they work for him.",
            "At the end of the night the granite mortar comes off the stall's shelf into the last light, pestle ready; it is the rhythm the ad's lines must be ground against to be true.",
        ],
        line="Lek writes the ad to the mortar's rhythm — pestle down on the beat, a word per stroke — and Je Fah reads it over his shoulder until she's saying it with him, the two voices finding the same pace the way the soi finds its own. 'There,' she says. 'That's the line the tower couldn't write.'",
        bubble="The new ad is ground out at the gate's rhythm",
        after="The ad is already written; the rhythm already holds.",
        act=dict(
            give="Grind out the words and give Je Fah the page, unpaid",
            keep="Write the lines and keep the notebook — his words stay where he can see them",
            work="Put the words to work as the wage they are: per word, per stroke, per baht",
        ),
    ),
    goal=dict(turn='fah_turn_6', reward='obj_coin_stack',
        objective="Je Fah wants the tower's favor answered before the brand week ends.",
        line="Je Fah plays the tower's man the new ad over the phone, the camp's coins clicking softly against her ring in the background, and the silence on the line lasts exactly long enough to become respect. 'We'll take it,' the tower says, 'as is.' Nobody at the gate cheers; the gate just opens, which is the camp's way of cheering.",
        bubble="The tower takes the ad as is",
    ),
)

Q['lvl_017'] = dict(
    other='char_je_fah', core_a='obj_biscuit_tin', core_b='obj_stamp_keys',
    statement="The broker wrote his new fee in a hand no one at the camp can follow, and Ko Naing's room is at stake. Get the fee read aloud by someone who reads contracts nightly — put the strip's books on the broker's arithmetic, then post the fair fee where the camp can check it when the night finishes its rounds.",
    a=dict(
        objective="Get the broker's fee read by someone who reads contracts nightly.",
        clues=[
            "The broker's fee is written to be unreadable, and an unreadable fee needs a reader the broker can't frighten — the biscuit tin of ledgers is the strip's own contract, nine years nightly, and it has never once been fooled by a hand.",
            "Je Fah reads ad contracts the way other people read the weather; she is at the midnight machines with her ring light, and her patience for men who bill like storms is famously short.",
        ],
        line="Je Fah reads the broker's fee over the tin's open lid, line by line, in the voice she uses for bad products. 'There. There. And there — that's not a fee, that's a typo with ambition.' She swings her ring light onto the folding table and plants herself before it. 'Bring the papers here. This light has unmasked better men than him.'",
        bubble="Je Fah sets her ring light over the broker's fee",
        after="The fee is already under the light; Je Fah is already reading.",
        act=dict(
            give="Open the tin for Je Fah and let the reading be her gift to the camp",
            keep="Hold the tin back — the strip's books don't open for a broker's arithmetic",
            work="Put the tin to work as the fee's measuring stick: every line against nine years of honest columns",
        ),
    ),
    b=dict(
        objective="Give Ko Naing the fair reading, witnessed at the ring light.",
        clues=[
            "Ko Naing's room hangs on a fee he cannot read, and the only reading that will hold is one he watched happen — the ring light is still standing over the broker's paper, and the witness it lit is the camp's by right.",
            "Ko Naing is at the bench with tomorrow's money and tomorrow's room in the same envelope; the reading belongs to him before the stall opens.",
        ],
        line="Ko Naing stands inside the ring light's circle like a man in a doorway of good weather and listens to the fair fee read plain — the real number, the typo struck, the broker's appetite counted out loud. He exhales a month. 'Then the room stays. The number I can carry.' The light stays up; nobody wants to be the one to turn it off.",
        bubble="Ko Naing hears the fair fee inside the ring light",
        after="The fair fee is already heard; the room already stays.",
        act=dict(
            give="Give Ko Naing the reading and let the light stay up all night",
            keep="Hold the reading back one hour — a witness should sleep on it",
            work="Put the reading to work as the envelope's new arithmetic: fair fee, room kept",
        ),
    ),
    c=dict(
        objective="When the last round is taken, post the fair fee where the camp can check it forever.",
        clues=[
            "When the night finishes its rounds, the fair fee must live where the whole camp can check it against the broker's chalk — the stamp-drawer keys certify the fair copy, and a stamped fee is a fee the broker must argue with a seal.",
            "At the end of the night the chalk board by the change machine is wiped to grey, waiting for the night's last writing; it is the board every camp worker reads on the way to the gate.",
        ],
        line="The fair fee takes the stamp — FAIR FEE, WITNESSED, ROOM KEPT — and the certified chalk goes up on the board where the camp queues every morning. Tomorrow the broker will read his own arithmetic, certified, at eye height, in chalk that out-argues him. The machines turn. The board holds.",
        bubble="The fair fee is posted, stamped, at eye height",
        after="The board already holds; the camp already reads.",
        act=dict(
            give="Post the fair fee unsigned — the number is the camp's, not the shop's",
            keep="Certify it and keep the fair copy — stamped papers have a way of walking off",
            work="Put the chalk to work as the gate's mirror: the broker's fee, corrected in public",
        ),
    ),
    goal=dict(turn='ko_naing_turn_7', reward='obj_share_envelope',
        objective="Ko Naing wants the room's fate known before his wife calls again.",
        line="The wife calls from six hundred miles at the hour she always calls, and this time Ko Naing answers before the second ring. 'The room stays,' he says, in Mon first — the language the room is actually in — and then in Thai, for the sending: 'The fee is fair now. A woman with a ring light read it.' He hangs up holding the envelope like a kept promise.",
        bubble="The room stays — told in Mon first",
    ),
)

Q['lvl_018'] = dict(
    other='char_mae_tim', core_a='obj_score_report', core_b='obj_word_notebook',
    statement="The agent wants the last rai and has offered earnest money for the deed, and the surveyor's pegs multiply every morning. Give the offer a weighing the bench will accept — put the state's number and Mae Tim's escrow on it, then write the rai's answer where the whole soi can read it when the night finishes its rounds.",
    a=dict(
        objective="Get the agent's offer weighed where the bench will accept it.",
        clues=[
            "The agent's number is large and the rai's case is small, and a large number needs weighing against paper that can't be bought — the score report is the state's arithmetic, three points short, and it has weighed bigger numbers than this.",
            "Mae Tim holds the bench, the circle, and — tonight — the agent's earnest money in escrow; she is the only weighing the soi will accept without an argument.",
        ],
        line="Mae Tim sets the score report beside the agent's card on the counter and weighs the offer the way she weighs everything: out loud, in public, against the strip's arithmetic. 'Large number. Small paper. The paper's honest.' She slides the escrow — the agent's own coin stack, counted twice — across to Lek. 'Hold it where he can see it held. Earnest money behaves better in public.'",
        bubble="Mae Tim puts the agent's escrow in Lek's public keeping",
        after="The offer is already weighed; the escrow is already public.",
        act=dict(
            give="Weigh the offer for Mae Tim for free — the bench's arithmetic is the soi's",
            keep="Hold the report back — the state's paper shouldn't sit in a bidding war",
            work="Put the number to work as the offer's scale: large against honest",
        ),
    ),
    b=dict(
        objective="Give Ko Naing the escrowed coins — the offer, held where the camp can see it.",
        clues=[
            "The deed's fate is the camp's fate — the tower rises or the rai stays on every wage the gate sends home — and the escrow must sit with the man the camp already trusts with its sending; the coin stack is the offer made visible.",
            "Ko Naing counted the pegs this morning and knows what a mark means; he is the one at the laundromat who can hold the camp's worry without dropping it.",
        ],
        line="Ko Naing takes the escrow the way he takes rebar — two hands, tested weight, professional nod. 'I hold it where the gate sees it.' The coins sit in the tea stall's window all evening, the agent's own money watching the agent's own pegs, and every man who queues to send money home reads the scene correctly.",
        bubble="Ko Naing holds the escrow where the gate can see it",
        after="The escrow already sits in the stall window; the gate already reads it.",
        act=dict(
            give="Give Ko Naing the escrow — the camp's worry belongs with the camp's sender",
            keep="Hold the coins at the laundromat — escrow is safer with the machines than the tea stall",
            work="Put the escrow to work as the gate's billboard: the offer, visible, countable",
        ),
    ),
    c=dict(
        objective="When the last round is taken, write the rai's answer where the whole soi can read it.",
        clues=[
            "When the night finishes its rounds, the rai's answer must exist in words the agent can't misquote — the word notebook has the soi's clearest hand, and an answer written there is an answer that travels without changing.",
            "At the end of the night the granite mortar stands where the soi's food is made, the one place every reader of the answer will pass before they pass the pegs; it is the weight the written answer waits under, held by the soi's own table.",
        ],
        line="Lek writes the rai's answer fair — OFFER WEIGHED. EARNEST HELD. PEGS CHALLENGED. — and pins the page under the mortar where the soi eats. By the first som tam of morning the whole strip has read it, and the agent, who misquotes everything, finds for once that the soi has a written version to check him against.",
        bubble="The rai's answer is written and weighed under the mortar",
        after="The answer already holds its stone; the soi already reads.",
        act=dict(
            give="Write the answer and give it to the soi, unsigned",
            keep="Write it and keep the page — the notebook keeps what the rai can't hold",
            work="Put the answer to work as the strip's position: written, pinned, sent on",
        ),
    ),
    goal=dict(turn='ko_turn_7', reward='obj_tea_glass',
        objective="Ko Naing wants the pegs' count known to the whole queue.",
        line="Ko Naing chalks the morning's count on the stall's board — one peg more than yesterday, in his own steady numbers — and the queue reads it the way it reads the price of eggs: daily, silently, and with decisions forming. He pours the broker's tea without being asked. Even counters get thirsty.",
        bubble="The peg count goes up daily, in the camp's own hand",
    ),
)


# ---------------------------------------------------------------- runner
# Reward chain (locked): reward(L) = obj_X of the next level in the cycle —
# the preliminary object of another episode. X = old sceneObjects[0]['ids'][0].
CHAIN = ['lvl_001', 'lvl_009', 'lvl_002', 'lvl_017', 'lvl_018', 'lvl_005',
         'lvl_016', 'lvl_003', 'lvl_015', 'lvl_004', 'lvl_010', 'lvl_014',
         'lvl_007', 'lvl_011', 'lvl_008', 'lvl_006', 'lvl_012', 'lvl_013']

old_levels = {f.split('/')[-1][:-5]: json.load(open(f))
              for f in sorted(glob.glob(os.path.join(SRC_LEVELS_DIR, 'lvl_*.json')))}
# Source must be the OLD schema (D5) — a new-schema file here means someone
# pointed the generator at already-generated output. Refuse loudly.
for lid, d in old_levels.items():
    if 'outcomeRules' not in d:
        raise SystemExit(
            f'{lid} in SRC_LEVELS_DIR is not old-schema (no outcomeRules) — '
            'refusing to generate from generated files')

X_OF = {lid: old_levels[lid]['sceneObjects'][0]['ids'][0] for lid in CHAIN}
Y_OF = {lid: old_levels[lid]['sceneObjects'][0]['ids'][1] for lid in CHAIN}
REWARD_OF = {CHAIN[i]: X_OF[CHAIN[(i + 1) % len(CHAIN)]] for i in range(len(CHAIN))}


def carried_desc(oid, giver):
    orig = (OBJDB.get(oid) or {}).get('description', OBJ_NAME.get(oid, oid))
    return (orig.rstrip('.') +
            f". Tonight it is in Lek's hands, handed over by {giver}.")


def build_level(lid):
    o = old_levels[lid]
    q = Q[lid]
    frc = o['frc']
    other = q['other']
    X, Y = X_OF[lid], Y_OF[lid]
    core_a, core_b = q['core_a'], q['core_b']
    a_id, b_id, c_id = f'{lid}_a', f'{lid}_b', f'{lid}_c'

    stages = [
        dict(id=a_id, objective=q['a']['objective'], item=core_a, target=other,
             gateTurns=False, clues=q['a']['clues'], actions=q['a']['act'],
             speaker=other, line=q['a']['line'], bubble=q['a']['bubble'],
             afterLine=q['a']['after'],
             world={'addToLek': [X], 'hideSceneObjects': [X],
                    'setObjectDesc': {X: carried_desc(X, FRC_NAME[other])}}),
        dict(id=b_id, objective=q['b']['objective'], item=X, target=frc,
             gateTurns=False, clues=q['b']['clues'], actions=q['b']['act'],
             speaker=frc, line=q['b']['line'], bubble=q['b']['bubble'],
             afterLine=q['b']['after'],
             world={'removeFromLek': [X], 'giveCharObject': {frc: X},
                    'setObjectDesc': {X: (OBJDB.get(X) or {}).get('description', OBJ_NAME.get(X, X)).rstrip('.')
                                      + f". Tonight {FRC_NAME[frc]} carries it."}}),
        dict(id=c_id, objective=q['c']['objective'], item=core_b, target=Y,
             gateTurns=True, clues=q['c']['clues'], actions=q['c']['act'],
             speaker=None, line=q['c']['line'], bubble=q['c']['bubble'],
             afterLine=q['c']['after'], world={}),
    ]

    goal = q['goal']
    frc_goal = dict(who=frc, objective=goal['objective'],
                    needsStages=[a_id, b_id], turn=goal['turn'],
                    rewardObject=goal['reward'], line=goal['line'],
                    rewardBubble=goal['bubble'])

    # Turn results: keep speaker/line as the review payload, strip every
    # grant artifact (quest world effects are the only grant mechanism).
    turn_results = {}
    for tid, r in o['turnResults'].items():
        bubble = r.get('bubble', '') or ''
        if bubble.lower().startswith(('received', 'got', 'gained')):
            bubble = ''
        turn_results[tid] = {'speaker': r.get('speaker'),
                             'line': r.get('line', ''), 'bubble': bubble}

    # Objects: everything this level can name, from the global DB — dealt
    # items, quest items/targets, rewards, AND every object the kept turns
    # reference (the review payload displays their names; a missing record
    # would render a raw id). The scene LIST stays [X, Y] by design; a fat
    # objects map does not add scene targets.
    turn_refs = []
    for t in o['turns']:
        u = t.get('uses')
        if isinstance(u, str) and u.startswith('obj_'):
            turn_refs.append(u)
        tg = t.get('target')
        if isinstance(tg, dict) and str(tg.get('id', '')).startswith('obj_'):
            turn_refs.append(tg['id'])
    obj_ids = list(dict.fromkeys(
        list(o.get('lekInventory', [])) + [X, Y, REWARD_OF[lid],
                                           goal['reward']]
        + [s['item'] for s in stages] + [s['target'] for s in stages]
        + turn_refs))
    objects = {oid: OBJDB[oid] for oid in obj_ids if oid in OBJDB}
    missing = [oid for oid in obj_ids if oid not in OBJDB]

    return dict(
        id=o['id'], title=o['title'], location=o['location'],
        episodeId=o.get('episodeId'), frc=frc, cast=[frc, other],
        reward=REWARD_OF[lid],
        opening=o['opening'], turns=o['turns'], finale=o['finale'],
        turnResults=turn_results,
        lekInventory=o['lekInventory'],
        sceneObjects=[X, Y],
        quest=dict(statement=q['statement'], stages=stages),
        frcGoal=frc_goal,
        objects=objects,
    ), missing


def check(new):
    """Schema invariants every emitted level must satisfy."""
    probs = []
    lid = new['id']
    stages = new['quest']['stages']
    if len(stages) != 3:
        probs.append('stages != 3')
    if [s['gateTurns'] for s in stages] != [False, False, True]:
        probs.append('gateTurns pattern wrong')
    inv = set(new['lekInventory'])
    X, Y = new['sceneObjects']
    frc = new['frc']
    a, b, c = stages
    if a['item'] not in inv: probs.append('A item not dealt')
    if b['item'] != X: probs.append('B item != X')
    if c['item'] not in inv: probs.append('C item not dealt')
    if {a['target'], b['target']} != {frc, new['cast'][1]}:
        probs.append('A/B targets != cast pair')
    if c['target'] != Y: probs.append('C target != Y')
    for s in stages:
        if len(s['clues']) != 2: probs.append(f"{s['id']} clues != 2")
        if set(s['actions']) != {'give', 'keep', 'work'}:
            probs.append(f"{s['id']} actions incomplete")
        for k in ('objective', 'line', 'bubble', 'afterLine'):
            if not s.get(k): probs.append(f"{s['id']} missing {k}")
    fg = new['frcGoal']
    if fg['needsStages'] != [a['id'], b['id']]: probs.append('needsStages wrong')
    if fg['who'] != frc: probs.append('frcGoal.who != frc')
    for oid in [a['item'], b['item'], c['item'], X, Y, new['reward'],
                fg['rewardObject']]:
        if oid not in new['objects']: probs.append(f'{oid} missing from objects')
    if len(new['turns']) != 8: probs.append('turns != 8')
    for t in new['turns']:
        if t['id'] not in new['turnResults']: probs.append(f'{t["id"]} no result')
    return probs


def main():
    all_missing = {}
    for lid in sorted(Q):
        new, missing = build_level(lid)
        all_missing[lid] = missing
        probs = check(new)
        out = os.path.join(LEVELS_DIR, f'{lid}.json')
        with open(out, 'w') as f:
            json.dump(new, f, ensure_ascii=False, indent=2)
        status = 'OK ' if not probs else 'FAIL'
        print(f'{status} {lid}: cast={[FRC_NAME[c] for c in new["cast"]]}, '
              f'X={OBJ_NAME[X_OF[lid]]}, Y={OBJ_NAME[Y_OF[lid]]}, '
              f'reward={OBJ_NAME[REWARD_OF[lid]]}, stages=3')
        for p in probs:
            print('     !!', p)
        for oid in missing:
            print('     ?? not in OBJDB:', oid)
    # Chain sanity: every reward is the next level's X and forms a full cycle.
    assert sorted(REWARD_OF) == sorted(CHAIN)
    for lid in CHAIN:
        assert REWARD_OF[lid] == X_OF[CHAIN[(CHAIN.index(lid) + 1) % len(CHAIN)]]
    print('chain OK:', ' -> '.join(f"{c}:{OBJ_NAME[X_OF[c]]}" for c in CHAIN[:4]), '...')


if __name__ == '__main__':
    main()
