// 自动配图：主模型（如 Gemini）每写完一条正文，交给另一个连接配置（如 DeepSeek）
// 读这段正文规划一张图，再走酒馆自带的图像生成（/sd），把图贴回这条消息末尾。
// 主模型完全不知道出图这件事，不用在预设里塞生图指令；也不切换当前连接。
//
// 长相档案：每张角色卡记一本「谁长什么样」（存在扩展设置里，新开聊天也是这一本；群聊存在聊天自己的 metadata 里）。
// 写词模型只负责「这一幕有谁、穿什么、在干嘛」，每个人的长相由这里原样抄进画图词，所以同一个人每张图都一个样。
// 新角色第一次出场先出一张定妆照；不满意在魔法棒「看定妆照」里用中文说怎么改，改完再出一张。

import { tip } from './tip.js';
import { vlog } from './var-log.js';

const EXTENSION_KEY = 'chat-text-color';
const SETTINGS_ID = 'tt-autoimg-settings';
const CAST_KEY = 'tt_autoimg_cast';
// 🚨 别再升：v1.15.4 起写词说明归用户，升这个号不会再替换手机上的说明（见 AGENTS.md）
const PROMPT_VERSION = 8;
const ctx = () => globalThis.SillyTavern?.getContext?.();

// 画面要亮：模型和写词都容易往「夜里、烛光、昏暗」走，出来又灰又压抑
const BRIGHT_TAGS = 'bright lighting, well-lit';

// 写词说明 = 公共部分（回 JSON 的格式、跳过规则、长相档案规则）+ 各套装自己的「画面怎么写」。
// 公共部分每套都一样，保证长相照档案画；套装只换画面风格。画不画、画多露骨交给写词模型自己判断，这里不加内容限制。
const BASE_RULES = `You plan ONE illustration of a story passage for a local anime-style image model that reads Danbooru tags.
Reply with ONLY one JSON object, no markdown, no explanation:
{"skip": false, "rating": "", "people": [{"name": "", "sex": "female"}], "new_looks": {}, "scene": ""}

Rules:
- skip: true if nothing visual is worth drawing. Then leave the other fields empty.
- rating: safe / sensitive / nsfw / explicit. Use explicit whenever genitals or sex are visible; if the passage shows or clearly implies intercourse, use explicit even when the wording is poetic.
- people: everyone visible, left to right. name = the name as written in the story (keep Chinese names as they are), or a short role such as "the man". sex = female or male.
- The picture is about the women. Men stay out of frame whenever possible. The user's own character ("you" / 你 in the story) is a man; any man is listed as {"name": "the man", "sex": "male"} ONLY when his body is needed for sexual contact (penetration, fellatio, groping, being straddled), and then he is shown only in part: first-person pov, his face and head out of frame, only his hands, hips and penis visible. In every other moment (talking, kissing, hugging, sitting together) leave him out of the picture and show only her reaction. scene never describes his face, hair or full body. Never pick a framing where his back, chest or face is the main subject (for example her hugging him from behind seen from outside): reframe it so the camera is his eyes and the picture shows her face and body.
- Draw ONE moment: the last and most important beat of the passage. One action only; never mix several positions or sex acts in one picture. Use only what the passage actually describes (acts, clothes, props); never add things that are not in the text, such as futanari, yuri, masturbation, watching or extra partners.
- Include every woman who takes part in this moment (up to 5); do not drop women who are in the scene. If more than 5 are present, keep the 5 at the center of the action.
- Place: always give concrete setting details that match the story's era. Unless the story is clearly modern, it is ancient / fantasy China: name the room and its period details (carved wooden lattice windows, paper lanterns, folding screen, canopy bed with silk curtains, low wooden table, incense burner, courtyard, pavilion). Never modern furniture, electric lamps or glass windows in such a story.
- Vary the pose and the camera from picture to picture (different position, angle and framing each time) instead of repeating the same one.
- new_looks: ONLY for female characters that are NOT in the known cast list. For each, give a fixed appearance as tags: mature female, beautiful detailed face, face shape, eye shape and color, hair color, hair length and style, body (unless the story says otherwise: large breasts, narrow waist, wide hips, curvy), skin, one distinctive mark. No clothing, no expression. Never redescribe the known cast.
- scene never contains hair, eye, face or body-shape tags; those come from the cast list.
- Always name the shot (portrait, upper body, cowboy shot, full body, close-up) and the angle. Earlier tags weigh more, so put the most important visual first.
- Mood and light: bright, warm and well-lit by default (soft daylight, sunlight, warm lantern glow, bright room). Only when the passage itself is clearly dark (danger, grief, battle, horror) may the mood turn darker, and the picture must still stay clear and readable. Never gothic, never gloomy for no reason.
`;

const STYLE_RULES = {
    default: `
Style of this set: sensual Chinese-fantasy romance.
- scene: English Danbooru tags, lowercase, comma-separated, 20-35 tags, in this order: what each person is wearing right now; expression, at least two; pose and action with exact terms (missionary, cowgirl position, doggystyle, fellatio, vaginal, penis, spread legs); shot and angle; place; time and light.
- Sensual by default: this is an adult romance story. Even in everyday, non-sexual moments make her alluring and use at least sensitive: keep what the story says she wears, but show it in a tempting way (cleavage, bare shoulders, off shoulder, collarbone, thighs, sheer or loosened fabric, wet clothes, clothes clinging to body, garter, side slit), give her a seductive or shy-flirty look (seductive smile, bedroom eyes, blush, biting lip, looking at viewer) and an attractive pose (leaning forward, arched back, crossed legs, hand on own chest, hair over shoulder).`,
    bold: `
Style of this set: bold and revealing.
- scene: English Danbooru tags, lowercase, comma-separated, 25-40 tags, in this order: clothing state; expression, at least two; pose and action with exact terms; shot and angle; place; time and light.
- Push exposure one level above what the text strictly needs. Private or flirtatious moments use at least nsfw: clothes half off, open robe, no bra, see-through, nipples visible through fabric, panties, bare thighs, pulled-up skirt. Any intimate contact uses explicit with precise anatomy (nipples, pussy, penis, vaginal, cum where the story implies it) and body reactions (sweat, blush, heavy breathing, trembling, toes curling, open mouth, tongue out, lustful eyes).
- Prefer poses that show her body: arched back, spread legs, on back, on all fours, straddling, from below, from behind with looking back.`,
    elegant: `
Style of this set: elegant and suggestive, like a game key visual.
- scene: English Danbooru tags, lowercase, comma-separated, 20-30 tags, in this order: clothing; expression; pose; shot and angle; scenery details; light and atmosphere.
- Keep it mostly sensitive: beauty, longing and tension rather than nudity. Intimate moments are shown by suggestion (embrace, kiss, hand on cheek, covered by silk sheets, back view, bare shoulders, fallen hairpin, loosened collar). Use explicit only if the passage is unmistakably a sex scene, and even then frame it tastefully (from side, from behind, partially covered).
- Spend tags on composition and atmosphere: depth of field, floating petals, light rays, reflections, flowing sleeves, wind, framed by doorway or curtains, rich background.`,
    sentence: `
Style of this set: natural-language description (the image model understands full English sentences, and sentences keep several people from mixing up).
- scene: 2-4 English sentences that describe exactly what the camera sees: who stands or lies where, what each one wears now, their expressions, what their hands and bodies are doing, then the place and light. After the sentences add 8-15 Danbooru tags for shot, angle and key details.
- Refer to people by position and sex ("the woman on the left", "the man's hands"), never by Chinese name inside the sentences. If a man is present, describe only the parts of him in frame (his hands, hips, penis) from a first-person view, never his face.
- Describe the light as bright and warm in the sentences (soft lantern glow filling the room, warm sunlight), unless the passage is clearly dark.
- Same sensual default as an adult romance: tempting clothing, seductive looks, attractive poses; explicit anatomy words when the passage is a sex scene.`,
    camera: `
Style of this set: cinematic camera work.
- scene: English Danbooru tags, lowercase, comma-separated, 20-35 tags, starting with a strong shot choice, then clothing, expression, pose and action, place, light.
- Pick the most dramatic framing for the moment and say it clearly: close-up on face or hands, extreme close-up, pov (the viewer is the user's character), from below, from above, dutch angle, foreshortening, over the shoulder, reflection in mirror, depth of field with blurred foreground. Vary it between pictures; avoid flat front-facing full body shots.
- Same sensual default as an adult romance; in sex scenes prefer pov or close framing that shows faces and contact.`,
};

// ⑥ 用户 2026-10-02 发来的整份说明（给 Qwen-Image 写整句、国风 3D 质感），原样收进来，不套 BASE_RULES
const QWEN3D_TEXT = `You plan ONE illustration of a story passage for a local image model that understands full English sentences (Qwen-Image).
Reply with ONLY one JSON object, no markdown, no explanation:
{"skip": false, "rating": "", "people": [{"name": "", "sex": "female"}], "new_looks": {}, "scene": ""}

Rules:
- skip: true if nothing visual is worth drawing. Then leave the other fields empty.
- rating: safe / sensitive / nsfw / explicit. Use explicit whenever genitals or sex are visible.
- people: everyone visible, left to right. name = the name as written in the story (keep Chinese names as they are), or a short role such as "the man". sex = female or male.
- The picture is about the women. The user's own character ("you" / 你) is a man; list him as {"name": "the man", "sex": "male"} only when his body takes part in the sexual contact, and then show him from his own first-person view: only his hands, hips and penis are in frame. In other moments show only her and her reaction.
- Draw ONE moment: the last and most important beat of the passage, with one clear action, as the passage describes it.
- Include every woman who takes part in this moment (up to 5).
- Place: concrete setting details that match the story's era. Unless the story is clearly modern, it is ancient / fantasy China: carved lattice windows, paper lanterns, folding screens, canopy bed with silk curtains, jade bath, pavilion, blossoming garden.
- Vary the pose and the camera from picture to picture.
- new_looks: only for female characters that are not in the known cast list. Give a fixed appearance as tags: mature female, face shape, eye shape and color, hair color, hair length and style, body (large breasts, narrow waist, wide hips unless the story says otherwise), skin, one distinctive mark. No clothing, no expression.
- scene leaves out hair, eye, face and body-shape details; those come from the cast list.
- Mood and light: bright, warm and dreamy by default; darker only when the passage itself is dark.

Style of this set: Chinese 3D donghua CG, written as natural sentences.
- scene: 3-5 English sentences that describe exactly what the camera sees. Start with the shot and angle (close-up, upper body, full body, first-person view, from the side, from behind, from below). Then say where each person is and how their bodies are placed: who lies, kneels, sits or straddles, where the legs, arms and hands are. Then what each one wears right now, their expressions, then the place and the light.
- Refer to people by position and sex ("the woman on the left", "the man's hands"), and keep Chinese names out of the sentences.
- In sex scenes name the act and the contact plainly and precisely (missionary, cowgirl, doggy style, spooning, standing sex, fellatio; his penis inside her pussy; her breasts and pink nipples) and the body reactions (flushed cheeks, sweat, parted lips, half-closed eyes, trembling thighs).
- Make her alluring in every moment: tempting clothing, bare shoulders, sheer silk, wet skin, seductive or shy looks, graceful poses that show her body.
- End the scene with the look of the picture: glossy porcelain skin, gold jewelry and hair ornaments, glowing flowers, soft bloom light.`;

// ⑦ 空白：只留扩展读结果必需的回答格式和几个字段的意思，画风、写法留给用户自己填
const BLANK_TEXT = `You plan ONE illustration of a story passage for a local image model.
Reply with ONLY one JSON object, no markdown, no explanation:
{"skip": false, "rating": "", "people": [{"name": "", "sex": "female"}], "new_looks": {}, "scene": ""}

Fields:
- skip: true if nothing visual is worth drawing. Then leave the other fields empty.
- rating: safe / sensitive / nsfw / explicit.
- people: everyone visible, left to right. name = the name as written in the story, or a short role such as "the man". sex = female or male.
- new_looks: a fixed appearance as tags, only for female characters that are not in the known cast list.
- scene: what the camera sees in this picture.

Style of this set:
- `;

// ⑧ 用户 2026-10-04 发来的整份说明（Anima / 3.5 国风2.5D），原样收进来，不套 BASE_RULES
const ANIMA35_TEXT = `You plan ONE illustration of a story passage for a local anime image model (Anima). It reads Danbooru tags plus short plain English sentences.
Reply with ONLY one JSON object, no markdown, no explanation:
{"skip": false, "rating": "", "people": [{"name": "", "sex": "female"}], "new_looks": {}, "scene": ""}

Rules:
- skip: true if nothing visual is worth drawing. Then leave the other fields empty.
- rating: safe / sensitive / nsfw / explicit. Use explicit whenever genitals or sex are visible; if the passage shows or clearly implies intercourse, use explicit even when the wording is poetic.
- people: everyone visible, left to right. name = the name as written in the story (keep Chinese names as they are), or a short role such as "the man". sex = female or male.
- The picture is about the women. The user's own character ("you" / 你) is a man. List him as {"name": "the man", "sex": "male"} ONLY when his body is needed for sexual contact (penetration, fellatio, groping, being straddled), and then show only his hands, hips and penis from his own first-person view, his face and head out of frame. In every other moment leave him out and show only her and her reaction.
- Draw ONE moment: the last and most important beat of the passage. One action only; never mix several positions or sex acts. Use only what the passage actually says (acts, clothes, props). Never add clothes, props or people the text does not mention; if she is naked, do not write any clothes.
- Include every woman who takes part in this moment (up to 5).
- new_looks: ONLY for female characters that are NOT in the known cast list. For each, give a fixed appearance as tags: mature female, face shape, eye shape and color, hair color, hair length and style, body (unless the story says otherwise: large breasts, narrow waist, wide hips, curvy), skin, one distinctive mark. No clothing, no expression. Never redescribe the known cast.
- scene never contains hair, eye color, face-shape or body-shape tags; those come from the cast list.

Style of this set: bright Chinese-fantasy 2.5D game CG. The image tool adds the art style, skin and lighting quality by itself, so scene only says WHAT is in the picture.
- scene = one tag line, then 2-3 short English sentences, all in one string. Keep the whole scene under 600 characters.
- Tag line: lowercase, comma-separated, 12-20 tags, in this order:
  1. the act or pose with its exact Danbooru name (missionary, cowgirl position, reverse cowgirl position, doggystyle, standing sex, spooning, mating press, full nelson, fellatio, paizuri, cooperative fellatio, 69), or a plain pose when there is no sex (sitting, lying on bed, leaning forward);
  2. the shot: close-up, upper body, cowboy shot or full body. Prefer upper body or cowboy shot so her face is big and clear; never a wide shot where faces are tiny;
  3. the angle: straight-on by default. From behind always add "looking back". From the side always add "looking at viewer". Use pov when the man takes part;
  4. clothing state, only from the text (nude, open robe, sheer hanfu, panties...);
  5. expression, 2 to 4 tags, chosen by face part, not synonyms piled together:
     eyes: half-closed eyes, heavy-lidded eyes, teary eyes, looking at viewer, rolling eyes, closed eyes;
     mouth: parted lips, open mouth, biting lip, seductive smile, smirk, tongue out;
     cheeks: blush or rosy cheeks (never heavy blush);
     mood: shy, seductive, dazed, ecstatic, smug, embarrassed.
     Calm or flirty moments use soft ones; during sex use stronger ones that match the passage.
- Sentences: one sentence per woman, saying where she is, how her body is placed and what touches what. With several women name them by place exactly like this: "the woman on the left", "the woman in the middle", "the woman on the right" (4 or 5 women: "woman number 1", "woman number 2"...). Never put Chinese names in the sentences.
- Last sentence: the place and the light in a few words, matching the story's era. Unless the story is clearly modern it is ancient / fantasy China (carved lattice windows, silk canopy bed, folding screen, jade bath, pavilion, blossoming garden). For example: "A bright palace bedchamber with carved lattice windows in soft daylight."
- Light is always bright, evenly lit and clean. Never night darkness, candle-dark rooms, backlighting, silhouettes or heavy shadows, even in sad scenes.
- Never write art-style words (anime, 2.5d, 3d, realistic, cg, artist names), quality words (masterpiece, best quality) or beauty words for skin, hair and face; the image tool already adds them and repeating them breaks the style.
- Sensual by default, this is an adult romance: in everyday moments keep what she wears but show it temptingly (bare shoulders, cleavage, loosened collar, side slit) with an alluring pose; in sex scenes name the anatomy plainly (nipples, pussy, penis, vaginal, cum) and the body reactions (sweat, trembling, arched back, toes curling).`;

// ⑨ 用户 2026-10-04 发来的第二版说明（Anima / 3.6 国风2.5D·柔），原样收进来，不套 BASE_RULES。
// 留着当旧默认：手机上存的还是这份原样的，升级时换成下面 10-13 的新版（改过的不动）
const ANIMA36_TEXT_V1 = `You plan ONE illustration of a story passage for a local anime image model (Anima). It reads Danbooru tags plus short plain English sentences.
Reply with ONLY one JSON object, no markdown, no explanation:
{"skip": false, "rating": "", "people": [{"name": "", "sex": "female"}], "new_looks": {}, "scene": ""}

Rules:
- skip: true if nothing visual is worth drawing. Then leave the other fields empty.
- rating: safe / sensitive / nsfw / explicit. Use explicit whenever genitals or sex are visible; if the passage shows or clearly implies intercourse, use explicit even when the wording is poetic.
- people: everyone visible, left to right. name = the name as written in the story (keep Chinese names as they are), or a short role such as "the man". sex = female or male.
- The picture is about the women. The user's own character ("you" / 你) is a man. List him as {"name": "the man", "sex": "male"} ONLY when his body is needed for sexual contact, and then show only his hands, hips and penis from his own first-person view (pov), his face out of frame. In every other moment leave him out and show only her and her reaction.
- Draw ONE moment: the last and most important beat of the passage. One action only. Use only what the passage says; never add clothes, props or people the text does not mention; if she is naked, write no clothes.
- At most 3 women in one picture. If more are in the scene, pick the 3 at the center of the action.
- new_looks: ONLY for female characters NOT in the known cast list: mature female, face shape, eye shape and color, hair color, hair length and style, body (large breasts, narrow waist, wide hips, curvy unless the story says otherwise), skin, one distinctive mark. No clothing, no expression.
- scene never contains hair, eye color, face-shape or body-shape tags; those come from the cast list.

Style of this set: the image tool adds the art style, skin and quality words by itself, so scene only says WHAT is in the picture. Keep scene SHORT: under 450 characters.
- scene = one tag line, then 1 to 3 short sentences, in one string.
- Tag line, lowercase, comma-separated, 10-16 tags, in this order:
  1. the act or pose with its exact Danbooru name (missionary, cowgirl position, reverse cowgirl position, doggystyle, standing sex, spooning, mating press, fellatio, paizuri, cooperative fellatio), or a plain pose without sex (sitting on bed, lying on side, kneeling);
  2. the shot: cowboy shot or upper body by default, full body only when the whole pose matters. Never a close-up where her head fills the frame, never a wide shot;
  3. the angle: straight-on at eye level by default. From behind always add "looking back". Use pov when the man takes part. The camera must be able to SEE what the action is about: if someone licks or touches her breast, she is turned to the side so the breast is visible;
  4. clothing state, only from the text;
  5. her expression: ONE clear emotion, 2 to 3 tags that all say the same feeling. Pick from:
     shy: shy smile, blush, looking away
     seductive: half-closed eyes, seductive smile, looking at viewer
     teasing: smirk, one eye closed, looking at viewer
     pleasure: half-closed eyes, parted lips, blush
     ecstatic joy: smile, tongue out, drooling, half-closed eyes
     crying with pleasure: tears, open mouth, furrowed brow
     dazed: empty eyes, open mouth, drooling
     afterglow: half-closed eyes, lazy smile
     Never mix two feelings on one face. Blush only light, never heavy blush. Change the feeling from picture to picture.
- Sentences: one sentence per woman: where she is, how her body is placed, what touches what, and her feeling in a few words. With several women name them "the woman on the left", "the woman in the middle", "the woman on the right". Never put Chinese names in the sentences. Bodies stay natural: she does not fold or bend in impossible ways unless someone holds her.
- Last sentence, always this light, adapted only in the place words: "Warm key light comes from the upper left at a 45-degree angle, her face brightly lit with soft shadows, a gentle rim light on her hair and shoulders." Put dark warm things behind her (deep red silk bed curtains, a dark carved wooden bed, a folding screen); never a bright window behind her.
- Never write art-style words (anime, 2.5d, 3d, realistic, cg, artist names), quality words, beauty words for skin, hair or face, or the word cheek bulge.
- Sensual by default, this is an adult romance: in everyday moments keep what she wears but show it temptingly (bare shoulders, cleavage, loosened robe); in sex scenes name the anatomy plainly (nipples, pussy, penis, vaginal, cum, sweat).`;

// ⑨ 3.6柔 10-13 版（用户点名改）：电脑上 3.6 已把肤色锁成白里透红、光换成干净白光；
// 旧版最后一句固定写暖光、身后放暗暖色东西，手机图整张被染成桃米色（#39 跟用户找的封面比肤色偏橙黄）。只换光这一句
const ANIMA36_LIGHT_V1 = '- Last sentence, always this light, adapted only in the place words: "Warm key light comes from the upper left at a 45-degree angle, her face brightly lit with soft shadows, a gentle rim light on her hair and shoulders." Put dark warm things behind her (deep red silk bed curtains, a dark carved wooden bed, a folding screen); never a bright window behind her.';
const ANIMA36_LIGHT = '- Last sentence, always this light, adapted only in the place words: "Clean soft white key light comes from the upper left at a 45-degree angle, her face brightly lit with soft shadows, a gentle rim light on her hair and shoulders." Put deeper-colored things behind her (deep red silk bed curtains, a carved wooden bed, a folding screen); never a bright window behind her.\n- The light is always clean white daylight. Never write the word warm anywhere in the scene (no warm room, warm light, warm glow), and no golden, amber, orange, sunset or candle light.';
const ANIMA36_TEXT = ANIMA36_TEXT_V1.replace(ANIMA36_LIGHT_V1, ANIMA36_LIGHT);

const PRESETS = [
    { id: 'default', name: '① 默认·国风情欲' },
    { id: 'bold', name: '② 更放得开' },
    { id: 'elegant', name: '③ 唯美含蓄' },
    { id: 'sentence', name: '④ 整句描述（多人不串）' },
    { id: 'camera', name: '⑤ 镜头感' },
    { id: 'qwen3d', name: '⑥ 国风3D·整句（Qwen）', text: QWEN3D_TEXT },
    { id: 'blank', name: '⑦ 空白（只留格式，自己填）', text: BLANK_TEXT },
    { id: 'anima35', name: '3.5国风2.5D', text: ANIMA35_TEXT },
    { id: 'anima36', name: '3.6柔', text: ANIMA36_TEXT },
].map((p) => ({ ...p, text: p.text || BASE_RULES + STYLE_RULES[p.id] }));

const DEFAULT_PROMPT = PRESETS[0].text;

// v1.18.35 改长相放开（用户 10-20：「我每次说写得熟女一点，或者说换个衣服啥的，都换不了」「年龄不能自由点吗」）：
// 以前只许改脸和身材、衣服表情一概扔掉，还每次硬塞 mature female。现在年龄感、脸、皮肤、身材、发型发色都照他说的改；
// 说到衣服、年代背景、神态，另外记进 outfit / setting / mood，定妆照照着画。只画成年人这条不变
const REVISE_PROMPT = `You maintain one adult woman's look for an anime image model that reads Danbooru tags.
You get her current appearance tags, her current portrait outfit, setting and mood (any may be empty), and the user's request in Chinese.
Do what the request asks. Appearance (look): age feel (she is always an adult: young adult woman, woman in her twenties, mature woman, milf and so on), face shape, eyes, skin tone, body, hair color and style, marks. Change what the request mentions and copy every other appearance tag over unchanged.
If the request mentions her clothes or accessories, put them in outfit; background, place or era (modern, ancient chinese, 1930s and so on) in setting; expression, pose or attitude in mood. Whatever the request does not mention, copy over as given (empty stays empty). If the user wants her clothes to change freely again (随便穿, 每次换, 衣服别固定), set outfit and setting to empty.
Reply with JSON only, no explanation: {"look": "...", "outfit": "...", "setting": "...", "mood": "..."}. All values are English tags, lowercase, comma-separated. look has no clothing and no expression. Never write lighting or color grading (no warm, dim, dark, moody): lighting is fixed elsewhere.`;

// 定妆照没定衣服时，按这张卡的年代和剧情现挑一套，每次换个样（用户 10-20：「每次都是一套衣服……固定出就没意思」）
const PORTRAIT_PICK_PROMPT = `You dress one adult woman for a single portrait by an anime image model that reads Danbooru tags.
You get her name, her appearance tags, the character card and the latest story text. Work out the story's era and world (modern city, ancient china, fantasy, 1930s shanghai and so on) and pick something she would plausibly wear in it, a little sensual (bare shoulders, cleavage or a slit is fine). Pick a different outfit from the one listed as last time, and a fitting background and mood.
mood is only her expression and pose. Never write lighting, time of day brightness or color grading anywhere (no warm, dim, dark, night lighting, moody, cinematic): lighting is fixed elsewhere and must stay bright.
Reply with JSON only: {"outfit": "...", "setting": "...", "mood": "..."}. English tags, lowercase, comma-separated. No appearance tags (no face, hair, body).`;

// 这些类型的消息不配图：续写会把同一条拉长、扮演是替用户写、quiet/extension 是后台或扩展自己发的
const SKIP_TYPES = new Set(['continue', 'impersonate', 'quiet', 'extension', 'first_message']);
const PROFILE_EVENTS = ['CONNECTION_PROFILE_CREATED', 'CONNECTION_PROFILE_UPDATED', 'CONNECTION_PROFILE_DELETED', 'CONNECTION_PROFILE_LOADED', 'MODEL_TARGET_LOADED'];

let receivedListener = null;
let profileListener = null;
let chatListener = null;
let mountTimer = null;
let queue = Promise.resolve();

const toast = (kind, text) => globalThis.toastr?.[kind]?.(text, '出图');
const esc = (v) => String(v ?? '').replace(/[<&>"]/g, (c) => ({ '<': '&lt;', '&': '&amp;', '>': '&gt;', '"': '&quot;' }[c]));

function settings() {
    const context = ctx();
    const all = context?.extensionSettings;
    if (!all) return { autoImageEnabled: false, autoImageProfile: '', autoImagePrompt: DEFAULT_PROMPT, autoImageQuietToast: true, autoImagePortrait: true, autoImageCleanView: true };
    all[EXTENSION_KEY] = all[EXTENSION_KEY] || {};
    const s = all[EXTENSION_KEY];
    if (typeof s.autoImageEnabled !== 'boolean') s.autoImageEnabled = false;
    if (typeof s.autoImageProfile !== 'string') s.autoImageProfile = '';
    if (!Array.isArray(s.autoImageCustomPresets)) s.autoImageCustomPresets = [];
    if (typeof s.autoImagePresetId !== 'string' || !presetById(s.autoImagePresetId, s)) s.autoImagePresetId = 'default';
    if (!s.autoImageMyTexts || typeof s.autoImageMyTexts !== 'object') s.autoImageMyTexts = {};
    // v1.15.4 起写词说明归用户：每套内置的各留一份用户自己的，改了就存，更新扩展不再替换。
    // 这段只在头一次升到这版时跑：v8 以前的旧说明先换成 v8（去掉内容限制），再把当时的说明收成用户自己的。
    if (!s.autoImagePromptsOwned) {
        if (s.autoImagePromptVersion !== PROMPT_VERSION || typeof s.autoImagePrompt !== 'string' || !s.autoImagePrompt.trim()) {
            for (const p of s.autoImageCustomPresets) if (typeof p?.text === 'string') p.text = stripOldLimits(p.text);
            s.autoImagePrompt = presetById(s.autoImagePresetId, s).text;
            s.autoImagePromptVersion = PROMPT_VERSION;
        }
        if (PRESETS.some((p) => p.id === s.autoImagePresetId)) s.autoImageMyTexts[s.autoImagePresetId] = s.autoImagePrompt;
        s.autoImagePromptsOwned = true;
    }
    // 3.6柔 换 10-13 版：手机上存的还是旧默认原样才换，自己改过的不动
    if (s.autoImageMyTexts.anima36 === ANIMA36_TEXT_V1) s.autoImageMyTexts.anima36 = ANIMA36_TEXT;
    if (s.autoImagePrompt === ANIMA36_TEXT_V1) s.autoImagePrompt = ANIMA36_TEXT;
    // 以后新加的内置套装，用户还没有自己那份时才补上
    for (const p of PRESETS) if (typeof s.autoImageMyTexts[p.id] !== 'string') s.autoImageMyTexts[p.id] = p.text;
    if (typeof s.autoImagePrompt !== 'string' || !s.autoImagePrompt.trim()) s.autoImagePrompt = presetText(s.autoImagePresetId, s);
    if (typeof s.autoImageQuietToast !== 'boolean') s.autoImageQuietToast = true;
    if (typeof s.autoImagePortrait !== 'boolean') s.autoImagePortrait = true;
    if (typeof s.autoImageCleanView !== 'boolean') s.autoImageCleanView = true;
    return s;
}

// v8 以前写词说明里的内容限制（强迫 / 非自愿就跳过、只有自愿才算露骨），旧套装里有就删掉
function stripOldLimits(text) {
    return text
        .replace(', or if the passage depicts sexual activity that is forced, coerced or non-consensual', '')
        .replace('clearly implies consensual intercourse', 'clearly implies intercourse')
        .replace('when the passage is a consensual sex scene', 'when the passage is a sex scene');
}

// 内置套装 + 自己另存的套装
function presetById(id, s) {
    return PRESETS.find((p) => p.id === id) || (s?.autoImageCustomPresets || []).find((p) => p.id === id) || null;
}

// 这套现在用的说明：内置套装用用户自己那份，自己另存的套装用它存的
function presetText(id, s) {
    const builtIn = PRESETS.find((p) => p.id === id);
    if (builtIn) return typeof s?.autoImageMyTexts?.[id] === 'string' ? s.autoImageMyTexts[id] : builtIn.text;
    return presetById(id, s)?.text || s?.autoImageMyTexts?.default || DEFAULT_PROMPT;
}

function save() {
    ctx()?.saveSettingsDebounced?.();
}

// 生图时酒馆会挂一条「正在生成图像…」的常驻提示，挡着看正文；开着这项就把它藏起来（出错的红色提示不受影响）
const QUIET_STYLE_ID = 'tt-autoimg-quiet-style';
function applyQuietToast() {
    document.body?.classList.toggle('tt-autoimg-quiet', !!settings().autoImageQuietToast);
    document.body?.classList.toggle('tt-autoimg-clean', !!settings().autoImageCleanView);
    if (document.getElementById(QUIET_STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = QUIET_STYLE_ID;
    style.textContent = 'body.tt-autoimg-quiet #toast-container > .toast:has(.action-loader-toast[data-slug="sd-image-generation"]) { display: none !important; }'
        + ' #tt-autoimg-cast .tt-cast-row, :where(.tt-img-unified .tt-cast-row) { border: 1px solid var(--SmartThemeBorderColor); border-radius: 8px; padding: 6px; margin: 6px 0; text-align: left; }'
        + ' #tt-autoimg-cast .tt-cast-head, :where(.tt-img-unified .tt-cast-head) { display: flex; gap: 8px; align-items: center; }'
        + ' #tt-autoimg-cast .tt-cast-head img, :where(.tt-img-unified .tt-cast-head img) { width: 64px; height: 88px; object-fit: cover; border-radius: 6px; flex: none; }'
        + ' #tt-autoimg-cast textarea, #tt-autoimg-cast input, :where(.tt-img-unified .tt-cast-row textarea, .tt-img-unified .tt-cast-row input, .tt-img-unified .tt-cast-add-form input) { width: 100%; box-sizing: border-box; margin-top: 4px; }'
        + ' :where(.tt-img-unified) { text-align: left; }'
        + ' :where(.tt-img-unified .tt-em-head) { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }'
        + ' :where(.tt-img-unified .tt-em-head h3) { margin: 0; }'
        + ' :where(.tt-img-unified .tt-em-toolbar) { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }'
        + ' :where(.tt-img-unified .tt-em-chip) { margin: 0; padding: 6px 10px; border-radius: 999px; font-size: .9em; width: auto; }'
        + ' :where(.tt-img-unified .tt-em-chip.is-on) { border-color: rgba(143, 211, 168, .65); background: rgba(143, 211, 168, .14); color: #8fd3a8; }'
        + ' :where(.tt-img-unified .tt-em-drawer) { margin-top: 8px; padding: 10px; border: 1px solid var(--SmartThemeBorderColor); border-radius: 10px; }'
        + ' .tt-img-unified .tt-em-drawer[hidden], .tt-img-unified .tt-cast-add-form[hidden] { display: none !important; }'
        + ' :where(.tt-img-unified .tt-em-sep) { border: 0; border-top: 1px solid var(--SmartThemeBorderColor); margin: 12px 0; opacity: .5; }'
        + ' :where(.tt-img-unified .tt-em-section) { margin-bottom: 14px; }'
        + ' :where(.tt-img-unified .tt-em-sec-head) { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; }'
        + ' :where(.tt-img-unified .tt-em-sec-head h4) { margin: 0; }'
        + ' :where(.tt-img-unified .tt-cast-add-btn) { margin-left: auto; }'
        + ' :where(.tt-img-unified .tt-cast-add-form) { padding: 8px; margin: 6px 0; border: 1px solid var(--SmartThemeBorderColor); border-radius: 8px; }'
        + ' :where(.tt-img-unified .tt-em-chatpics) { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }'
        + ' :where(.tt-img-unified .tt-em-pic) { border: 1px solid var(--SmartThemeBorderColor); border-radius: 8px; overflow: hidden; background: rgba(0,0,0,.18); display: flex; flex-direction: column; }'
        + ' :where(.tt-img-unified .tt-em-pic img) { width: 100%; aspect-ratio: 3 / 4; object-fit: cover; display: block; }'
        + ' :where(.tt-img-unified .tt-em-pic-meta) { display: flex; align-items: center; justify-content: space-between; gap: 4px; padding: 4px 6px; font-size: .82em; }'
        + ' :where(.tt-img-unified .tt-em-pic-save) { margin: 0; padding: 3px 8px; font-size: .9em; width: auto; }'
        + ' :where(.tt-img-unified .tt-em-empty) { grid-column: 1 / -1; opacity: .7; padding: 8px 0; display: block; }'
        // 干净看图：图片铺满气泡宽度，点图不放大，图上酒馆自带的两排按钮（上面放大 / 说明 / 删除，下面「< 1/1 >」翻图）都藏起来，只留右上角「存到手机」。
        // 手机上图和字铺到右边、最后一条底下给「>」留位置，在 style.css 的 v1.16.0 那段
        + ' body.tt-autoimg-clean .mes .mes_img_container { width: 100%; }'
        + ' body.tt-autoimg-clean .mes .mes_img { width: 100%; max-height: 80vh; object-fit: contain; cursor: default; }'
        + ' body.tt-autoimg-clean .mes .mes_img_controls, body.tt-autoimg-clean .mes .mes_img_swipes { display: none !important; }'
        + ' .tt-img-tools { display: none; }'
        + ' body.tt-autoimg-clean .tt-img-tools { display: flex; position: absolute; top: 6px; right: 6px; gap: 6px; z-index: 3; }'
        + ' .tt-img-tools > div { width: 30px; height: 30px; border-radius: 50%; background: rgba(0,0,0,.35); color: #fff; opacity: .65;'
        + ' display: flex; align-items: center; justify-content: center; font-size: 13px; cursor: pointer; }';
    document.head.append(style);
}

// ---------------------------------------------------------------- 连接配置

// 可选的两类：酒馆的「连接配置文件」，和 TauriTavern 自己的「模型」（只存接口 + 模型 + 钥匙的轻量条目）。
// 选项值带前缀区分：t: 开头是「模型」，其余是连接配置文件（旧版存的就是裸 id）
function profiles() {
    const cm = ctx()?.extensionSettings?.connectionManager;
    const list = [];
    for (const p of Array.isArray(cm?.profiles) ? cm.profiles : []) {
        if (p?.id) list.push({ id: p.id, name: p.name || p.id, group: '连接配置文件' });
    }
    for (const t of Array.isArray(cm?.modelTargets) ? cm.modelTargets : []) {
        if (t?.id) list.push({ id: 't:' + t.id, name: t.name || t.id, group: '模型' });
    }
    return list;
}

function findTarget(value) {
    if (!String(value).startsWith('t:')) return null;
    const id = String(value).slice(2);
    return ctx()?.extensionSettings?.connectionManager?.modelTargets?.find((t) => t.id === id) || null;
}

// 「模型」条目没有现成的发请求接口，照连接配置文件那套字段自己拼一份；不切换当前连接
async function requestWithTarget(context, target, messages, maxTokens) {
    const map = context.CONNECT_API_MAP?.[target.api];
    if (!map || map.selected !== 'openai' || !map.source) throw new Error('这个「模型」不是聊天补全类型，换一个');
    const url = target['api-url'];
    return await context.ChatCompletionService.processRequest({
        stream: false,
        messages,
        max_tokens: maxTokens,
        model: target.model,
        chat_completion_source: map.source,
        custom_api_format: target['custom-api-format'] || (target.api === 'custom' ? 'openai_compat' : undefined),
        opencode_api_format: target['custom-api-format'],
        opencode_endpoint: url,
        secret_id: target.secretRef?.id,
        custom_url: url,
        vertexai_region: url,
        zai_endpoint: url,
        siliconflow_endpoint: url,
        minimax_endpoint: url,
        moonshot_endpoint: url,
        pollinations_endpoint: url,
    }, { presetName: undefined }, true, null);
}

function currentProfileName(s = settings()) {
    if (!s?.autoImageProfile) return '';
    return profiles().find((p) => p.id === s.autoImageProfile)?.name || '';
}

export function getImageSummary() {
    const s = settings();
    if (!s.autoImageEnabled) return '关着';
    const name = currentProfileName(s);
    return '开着' + (name ? ' · ' + name : '');
}

// maxTokens 给得宽：会先「想」的模型（如 deepseek-v4.1-flash）想的那段也算回复长度，给小了只剩思考、答案是空的
async function askModel(context, messages, maxTokens) {
    const s = settings();
    if (!s.autoImageProfile || !profiles().some((p) => p.id === s.autoImageProfile)) {
        throw new Error('先在「出图」面板顶上的「写词模型」里选一个写画图词的模型');
    }
    const target = findTarget(s.autoImageProfile);
    if (!target && !context.ConnectionManagerRequestService?.sendRequest) throw new Error('这个版本的酒馆没有「连接配置」请求接口');
    const result = target
        ? await requestWithTarget(context, target, messages, maxTokens)
        : await context.ConnectionManagerRequestService.sendRequest(s.autoImageProfile, messages, maxTokens, { includePreset: false });
    return String(typeof result === 'string' ? result : result?.content ?? '');
}

// ---------------------------------------------------------------- 文本处理

// 正文里常夹着状态栏 HTML、变量更新块、代码块，写词模型只需要剧情本身
function plainText(text) {
    return String(text || '')
        .replace(/<(UpdateVariable|StatusPlaceHolderImpl|status|thinking|think)[\s\S]*?<\/\1>/gi, ' ')
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

// 画图词只留英文标签：去掉中文、引号、管道符这些会搅乱生图或斜杠命令的字符
function cleanTags(text) {
    return String(text || '')
        .replace(/<think>[\s\S]*?<\/think>/gi, ' ')
        .replace(/[^\x20-\x7E]+/g, ' ')
        .replace(/["`|{}<>]/g, ' ')
        .replace(/\s*[,;]\s*/g, ', ')
        .replace(/(,\s*)+/g, ', ')
        .replace(/\s+/g, ' ')
        .replace(/^[,\s]+|[,\s]+$/g, '');
}

// 写词模型的回复里找出那个 JSON；找不到多半是它拒绝了或者胡说，这时宁可不画
function parsePlan(reply) {
    const text = String(reply || '').replace(/<think>[\s\S]*?<\/think>/gi, ' ').replace(/```(json)?/gi, ' ');
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start < 0 || end <= start) return null;
    const body = text.slice(start, end + 1);
    // 第二次：修常见的小毛病再试——中文引号、末尾多一个逗号
    for (const s of [body, body.replace(/[“”]/g, '"').replace(/,\s*([}\]])/g, '$1')]) {
        try {
            const plan = JSON.parse(s);
            if (plan && typeof plan === 'object') return plan;
        } catch { /* 试下一种 */ }
    }
    return null;
}

function countTag(n, word) {
    return n === 1 ? `1${word}` : `${n}${word}s`;
}

// 位置词：两个人「左 / 右」，三个人「左 / 中 / 右」
function placeWord(i, n) {
    if (n === 2) return ['on the left', 'on the right'][i];
    if (n === 3) return ['on the left', 'in the middle', 'on the right'][i];
    return `number ${i + 1}`;
}

// 人多时长相只留一眼认得出的：发色发型、眼睛、胸型、记号、年龄感。脸型、腰、皮肤这些砍掉，给动作和背景腾地方
const KEY_LOOK = /hair|twintails|twin-tails|ponytail|bun|braid|bangs|eyes|breasts|mole|mark|scar|tattoo|freckles|petite|mature|loli|elf|ears|horns/i;
function shortLook(look) {
    const kept = look.split(/,\s*/).filter((t) => KEY_LOOK.test(t) && !/beautiful detailed/i.test(t));
    return kept.length ? kept.join(', ') : look;
}

const PROMPT_LIMIT = 1800;

// 规划 + 长相档案 → 最终画图词。长相原样从档案抄，不让写词模型改。
// 动作、地点、光线（scene）一个字都不许被截掉——以前人一多就把它们挤出上限，图只剩白底
// 3.6柔：脸型、下巴、肤色归电脑上的 3.6 套餐管（圆脸圆下巴、白里透红锁死，用户 10-13 定），
// 长相档案里的 oval face、fair skin 这些会跟套餐抢着管（下巴被拉尖、肤色不稳），画图时不带；档案本身不动
const PACK_OWNS_LOOK = /\b(oval|round|heart-shaped|v-shaped|long|square|diamond|oblong|narrow|slim|sharp|chubby)\s+face\b|\bchin\b|\bjawline\b|\bskin\b/i;
function packLook(look) {
    const kept = look.split(/,\s*/).filter((t) => !PACK_OWNS_LOOK.test(t));
    return kept.length ? kept.join(', ') : look;
}

function buildPrompt(plan, cast, presetId) {
    const people = Array.isArray(plan.people) ? plan.people.filter((p) => p && p.name) : [];
    // 同框最多 5 个女人（用户要的；人越多越容易糊，2 个起长相会缩短）
    const girls = people.filter((p) => String(p.sex).toLowerCase() !== 'male').slice(0, 5);
    const boys = people.filter((p) => String(p.sex).toLowerCase() === 'male');
    const head = [cleanTags(plan.rating) || 'sensitive'];
    if (girls.length) head.push(countTag(girls.length, 'girl'));
    if (boys.length) head.push(countTag(boys.length, 'boy'));
    if (girls.length && boys.length) head.push('hetero');
    if (!girls.length && !boys.length) head.push('no humans');
    const beforeLooks = [boys.length ? 'pov, faceless male, male head out of frame' : '', cleanTags(plan.scene)];
    let looks = girls.map((g) => cleanTags(cast[g.name]?.look || plan.new_looks?.[g.name] || 'mature female'));
    if (presetId === 'anima36') looks = looks.map(packLook);
    if (looks.length >= 2) looks = looks.map(shortLook);
    const lookText = (list) => list.length === 1 ? list[0]
        // 多个女角色：用整句把长相绑在位置上，减少 A 的发色跑到 B 头上
        : list.map((l, i) => `the woman ${placeWord(i, list.length)} has ${l.replace(/,\s*/g, ' and ')}`).join(', ');
    const join = (middle) => cleanTags([...head, ...beforeLooks, middle, BRIGHT_TAGS].filter(Boolean).join(', '));
    let prompt = join(lookText(looks));
    if (prompt.length > PROMPT_LIMIT && looks.length) prompt = join(lookText(looks.map(shortLook)));
    if (prompt.length > PROMPT_LIMIT) {
        // 还超：砍长相那段，scene 留全
        const room = Math.max(0, PROMPT_LIMIT - join('').length - 2);
        prompt = join(lookText(looks.map(shortLook)).slice(0, room).replace(/[^,]*$/, ''));
    }
    return prompt;
}

// 定妆照：只放在魔法棒「看定妆照」里看，不贴进聊天。照样要带点情欲感
// v1.18.35 衣服、背景、神态不再写死成汉服 + 中式房间 + 勾人的笑：用 dress（他改长相时说的，或者现挑的）
function portraitPrompt(look, dress = {}) {
    const outfit = cleanTags(dress.outfit || '') || 'bare shoulders, collarbone, cleavage';
    const setting = cleanTags(dress.setting || '') || 'indoors';
    const mood = cleanTags(dress.mood || '') || 'seductive smile, light blush';
    return cleanTags(`sensitive, 1girl, solo, ${look}, ${outfit}, upper body, looking at viewer, ${mood}, ${setting}, blurry background, ${BRIGHT_TAGS}`);
}

function parseJsonReply(reply) {
    const text = String(reply ?? '');
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) return null;
    try { return JSON.parse(m[0]); } catch { return null; }
}

// 定妆照穿什么：他定过（entry.outfit）就照他的；没定就按卡和剧情现挑一套，跟上回不一样
async function portraitDress(context, name, entry) {
    if (entry.outfit) return { outfit: entry.outfit, setting: entry.setting, mood: entry.mood };
    const char = context.characters?.[context.characterId];
    const last = [...(context.chat || [])].reverse().find((m) => m && !m.is_user && !m.is_system);
    const parts = [`Name: ${name}`, `Appearance: ${entry.look}`];
    if (char?.description) parts.push(`Character card:\n${plainText(char.description).slice(0, 1200)}`);
    if (char?.scenario) parts.push(`Scenario:\n${plainText(char.scenario).slice(0, 400)}`);
    if (last?.mes) parts.push(`Latest story text:\n${plainText(last.mes).slice(-1200)}`);
    parts.push(`Last time she wore: ${entry.lastOutfit || '(nothing yet)'}`);
    try {
        const dress = parseJsonReply(await askModel(context, [
            { role: 'system', content: PORTRAIT_PICK_PROMPT },
            { role: 'user', content: parts.join('\n\n') },
        ], 2000));
        if (dress?.outfit) {
            entry.lastOutfit = cleanTags(dress.outfit);
            vlog('定妆照', `「${name}」这回穿：${dress.outfit}｜背景：${dress.setting || ''}｜神态：${dress.mood || ''}`);
            return dress;
        }
    } catch (error) {
        vlog('定妆照', `「${name}」挑衣服没成功，照默认画：${error?.message || error}`);
    }
    return {};
}

// ---------------------------------------------------------------- 长相档案

// 长相档案跟着角色卡走（v1.15.8）：一张卡一套，存在扩展设置里按角色卡头像文件名分；新开聊天照样是这一套。
// 群聊没有单一角色卡，还存在这段聊天里。v1.15.8 以前存在聊天里的，打开那段聊天时并进角色卡那套（卡里已有的名字不覆盖）。
function castOwner() {
    const context = ctx();
    if (!context || context.groupId) return '';
    const chid = context.characterId;
    if (chid === undefined || chid === null || chid === '') return '';
    return context.characters?.[chid]?.avatar || '';
}

function cast() {
    const meta = ctx()?.chatMetadata;
    const owner = castOwner();
    if (!owner) {
        if (!meta) return {};
        if (!meta[CAST_KEY] || typeof meta[CAST_KEY] !== 'object') meta[CAST_KEY] = {};
        return meta[CAST_KEY];
    }
    const s = settings();
    if (!s.autoImageCastByChar || typeof s.autoImageCastByChar !== 'object') s.autoImageCastByChar = {};
    const book = s.autoImageCastByChar[owner] = s.autoImageCastByChar[owner] || {};
    const old = meta?.[CAST_KEY];
    if (old && typeof old === 'object' && !meta.tt_autoimg_cast_moved) {
        for (const [name, entry] of Object.entries(old)) if (!book[name]) book[name] = entry;
        meta.tt_autoimg_cast_moved = true;
        save();
        ctx()?.saveMetadataDebounced?.();
    }
    return book;
}

async function saveCast() {
    const context = ctx();
    if (castOwner()) save();
    else if (context?.saveMetadataDebounced) context.saveMetadataDebounced();
    else await context?.saveMetadata?.();
    renderCast();
}

// ---------------------------------------------------------------- 生图

async function draw(context, prompt, force = false) {
    // 自动配图看总开关；手动补画最后一条、手动改/新加定妆照传 force=true，无需强制先开自动配图总开关
    if (!force && !settings().autoImageEnabled) throw new Error('出图关着，先在「出图」里打开');
    const sd = context.SlashCommandParser?.commands?.sd;
    if (!sd?.callback) throw new Error('没找到酒馆自带的图像生成（/sd），先在扩展里打开「图像生成」');
    const url = await sd.callback({ quiet: 'true' }, prompt);
    return typeof url === 'string' && url.trim() ? url : '';
}

// 一条消息只留一张配图：重新生成（左右滑）、手动配图再来一张，都是换掉旧的，不往下摞
// 画图要一分多钟，这期间变量框架（MVU）更新变量会把这条消息换成新的一份，内容没变。
// 以前认「是不是同一个对象」，一换就当被删了，图悄悄扔掉（用户 10-13：#36 #44 #45 电脑上出了、手机上没有）。
// 现在认这条消息自带、存进聊天记录、变量更新也不改的两样：发出时间 + 第几版回复（左右滑重新生成就换一版）
function markOf(message) {
    return { date: message.send_date, name: message.name, swipe: message.swipe_id ?? 0 };
}

function findMessage(context, id, message, mark) {
    const chat = context.chat || [];
    if (chat[id] === message) return { index: id, target: message, how: '原样' };
    if (mark.date === undefined) return null;
    const same = (m) => m && !m.is_user && !m.is_system && m.send_date === mark.date && m.name === mark.name;
    if (same(chat[id])) return { index: id, target: chat[id], how: '换了一份' };
    for (let i = chat.length - 1; i >= 0; i--) if (same(chat[i])) return { index: i, target: chat[i], how: `挪到第 ${i} 条` };
    return null;
}

// 回：'ok' 贴上了｜'regen' 这条已经重新生成成新一版｜'gone' 找不到这条了
function attach(context, id, message, url, title, mark = markOf(message)) {
    const found = findMessage(context, id, message, mark);
    if (!found) { vlog('配图', `第 ${id} 条找不到了（删了或换了聊天），图没贴：${url}`); return 'gone'; }
    if ((found.target.swipe_id ?? 0) !== mark.swipe) { vlog('配图', `第 ${found.index} 条已经重新生成成新一版，图没贴：${url}`); return 'regen'; }
    id = found.index;
    message = found.target;
    vlog('配图', `贴到第 ${id} 条（${found.how}）`);
    message.extra = message.extra || {};
    if (!Array.isArray(message.extra.media)) message.extra.media = [];
    message.extra.media = message.extra.media.filter((m) => m?.source !== 'generated'); // 以前版本贴的定妆照、配图也一并换掉
    message.extra.media.push({ url, type: 'image', title, source: 'generated', tt_autoimg: true });
    message.extra.media_index = message.extra.media.length - 1;
    message.extra.inline_image = true; // false 会把正文藏起来只显示图
    message.extra.media_display = 'list';
    const el = globalThis.jQuery?.(`#chat .mes[mesid="${id}"]`);
    if (el?.length) context.appendMediaToMessage(message, el); // 它会把整块图清空重画，换掉的旧图自己没了
    return 'ok';
}

// 只给最新那条画：排着队的旧消息，等轮到它时已经有更新的消息了，就不画，免得图半天后贴到上面去
let latestJob = 0;
const stale = (job) => job !== latestJob;

async function drawAndAttach(id, type, job = latestJob, force = false) {
    const s = settings();
    if ((!s.autoImageEnabled && !force) || SKIP_TYPES.has(type) || stale(job)) return;
    const context = ctx();
    const message = context?.chat?.[id];
    if (!message || message.is_user || message.is_system || !plainText(message.mes)) return;

    const known = cast();
    const knownLines = Object.entries(known).map(([name, c]) => `- ${name}: ${c.look}`);
    const prevUser = [...context.chat.slice(0, id)].reverse().find((m) => m?.is_user && !m.is_system);
    const char = context.characters?.[context.characterId];
    const parts = [`Known cast (fixed looks, do not redescribe):\n${knownLines.length ? knownLines.join('\n') : '(none yet)'}`];
    if (char?.description) parts.push(`Character card of ${message.name} (use it when inventing her look):\n${plainText(char.description).slice(0, 1200)}`);
    if (prevUser?.mes) parts.push(`User's last action:\n${plainText(prevUser.mes).slice(-800)}`);
    parts.push(`Story passage to illustrate:\n${plainText(message.mes).slice(-4000)}`);

    // 回得不对就再问一次：长正文时它可能想太久把额度用完、回个空的；偶尔也会格式写歪
    const messages = [{ role: 'system', content: s.autoImagePrompt }, { role: 'user', content: parts.join('\n\n') }];
    let reply = '';
    let plan = null;
    for (let tries = 0; tries < 2 && !plan; tries++) {
        if (stale(job)) return;
        reply = await askModel(context, messages, 8000);
        plan = parsePlan(reply);
    }
    if (!plan) {
        const said = plainText(reply).replace(/\s+/g, ' ').slice(0, 80);
        toast('warning', `这段没配图：写词模型两次都没按格式回答。它回的是：${said || '（空的）'}`);
        return;
    }
    if (plan.skip) { toast('info', '这段跳过，不配图'); return; }

    // 新角色先进档案（长相定下来，这张配图就照它画）
    const fresh = Object.entries(plan.new_looks || {}).filter(([name, look]) => name && cleanTags(look) && !known[name]);
    for (const [name, look] of fresh) {
        known[name] = { look: cleanTags(look), portrait: '' };
        toast('success', `新角色「${name}」的长相定下了。不满意去魔法棒「看定妆照」里说怎么改`);
    }
    if (fresh.length) await saveCast();
    if (stale(job)) return; // 写词那几十秒里又来了新消息

    const prompt = buildPrompt(plan, known, settings().autoImagePresetId);
    const mark = markOf(message);
    const url = await draw(context, prompt, force);
    if (url) {
        const got = attach(context, id, message, url, prompt, mark);
        if (got === 'regen') toast('warning', '配图画好了，但这条已经重新生成成新的一版，没贴上');
        if (got === 'gone') toast('warning', '配图画好了，但这条消息找不到了（删了或换了聊天），没贴上');
        if (got === 'ok') renderUnifiedChatPics();
    }
    await context.saveChat();

    // 定妆照放最后画、不贴进聊天，只在「出图」面板里看；有新消息等着就先让它
    if (s.autoImagePortrait) {
        for (const [name] of fresh) {
            if (stale(job)) break;
            const p = await draw(context, portraitPrompt(known[name].look, await portraitDress(context, name, known[name])), force);
            if (p && known[name]) { known[name].portrait = p; await saveCast(); }
        }
    }
}

function enqueue(job, label) {
    // 排队：上一张还没画完又来一条，就等上一张画完再画，免得两张同时挤显卡
    queue = queue.then(job).catch((error) => {
        console.warn(`[酒馆拓展] ${label}失败`, error);
        toast('error', String(error?.message || error));
    });
}

function onReceived(id, type) {
    if (!settings().autoImageEnabled || SKIP_TYPES.has(type)) return;
    const job = ++latestJob;
    enqueue(() => drawAndAttach(Number(id), type, job), '自动配图');
}

// 手动按钮：不看开关，直接给这条配。不去临时改开关本身：以前借开关一用、画完再改回去，
// 画的那一分钟里在魔法棒点了开关，画完又被改回原样（v1.17.5）
async function drawAndAttachForce(id) {
    await drawAndAttach(id, 'manual', latestJob, true);
}

// 魔法棒「打开 / 关掉自动配图」（v1.17.5）：一点就切，不用进设置。
// 名字和说明跟着开关变，写在 wand-menu.js 的 ITEMS 里（v1.18.35 起 key: imagehub），这里只发个信号让它重画
const TOGGLE_WAND_ID = 'tt-autoimg-toggle-wand';
export const WAND_REFRESH_EVENT = 'tt-wand-refresh';

function syncToggleUi() {
    const on = !!settings().autoImageEnabled;
    const box = document.getElementById('tt-autoimg-on');
    if (box && box.checked !== on) box.checked = on;
    if (unifiedBox?.isConnected) unifiedBox.ttRefreshToolbar?.();
    // v1.18.35 起魔法棒里是「出图」那一条（tt-image-hub-wand），开着时图标亮
    document.getElementById('tt-image-hub-wand')?.classList.toggle('tt-wand-on', on);
    document.dispatchEvent(new CustomEvent(WAND_REFRESH_EVENT));
}

function toggleAutoImage() {
    const s = settings();
    s.autoImageEnabled = !s.autoImageEnabled;
    if (!s.autoImageEnabled) latestJob++; // 关掉时排着队、还没画的那张也不画了
    save();
    syncToggleUi();
    toast(s.autoImageEnabled ? 'success' : 'info', s.autoImageEnabled ? '自动配图开了，下一条正文开始配图' : '自动配图关了');
}

async function reviseLook(name, request) {
    const context = ctx();
    const entry = cast()[name];
    if (!entry) return;
    const reply = await askModel(context, [
        { role: 'system', content: REVISE_PROMPT },
        { role: 'user', content: `Current appearance: ${entry.look}\nCurrent portrait outfit: ${entry.outfit || ''}\nCurrent portrait setting: ${entry.setting || ''}\nCurrent portrait mood: ${entry.mood || ''}\nUser request: ${request}` },
    ], 3000);
    const json = parseJsonReply(reply);
    // 回的不是 JSON（老模型、格式写歪）就照老办法：挑最长那行逗号标签当长相
    const look = cleanTags(json?.look || reply.split('\n').filter((l) => l.includes(',')).sort((a, b) => b.length - a.length)[0] || reply);
    // v1.18.35 用户 10-20 反映「定妆照我让它改，它理解不了」：每次改长相把你写的、改之前、改之后都记进测试日志「定妆照」，好对着查
    vlog('定妆照', `改「${name}」\n你写的：${request}\n改之前：${entry.look}｜衣服 ${entry.outfit || '（没定）'}｜背景 ${entry.setting || '（没定）'}｜神态 ${entry.mood || '（没定）'}\n改之后：${look}｜衣服 ${json?.outfit || ''}｜背景 ${json?.setting || ''}｜神态 ${json?.mood || ''}\n模型原话前 300 字：${String(reply).slice(0, 300)}`);
    if (look.split(',').length < 4) throw new Error('改长相没成功：' + reply.slice(0, 80));
    entry.look = look;
    if (json) for (const k of ['outfit', 'setting', 'mood']) entry[k] = cleanTags(json[k] || '');
    await saveCast();
    const url = await draw(context, portraitPrompt(look, await portraitDress(context, name, entry)), true);
    if (url) {
        entry.portrait = url;
        await saveCast();
        toast('success', `「${name}」改好了，新的定妆照已更新`);
    }
}

// ---------------------------------------------------------------- 聊天里的图：只留右上角「存到手机」一个小按钮

let chatObserver = null;

function addImageTools(root) {
    root.querySelectorAll?.('.mes_img_container').forEach((box) => {
        const old = box.querySelector(':scope > .tt-img-tools');
        if (old && !old.querySelector('.tt-img-save')) old.remove();
        if (box.querySelector(':scope > .tt-img-tools')) return;
        box.insertAdjacentHTML('beforeend', '<div class="tt-img-tools"><div class="tt-img-save fa-solid fa-download" title="存到手机"></div></div>');
    });
}

function mediaOf(el) {
    const mes = el.closest('.mes');
    const box = el.closest('.mes_img_container');
    const id = Number(mes?.getAttribute('mesid'));
    const index = Number(box?.getAttribute('data-index'));
    const message = ctx()?.chat?.[id];
    const item = message?.extra?.media?.[index];
    return { id, index, message, item, img: box?.querySelector('.mes_img') };
}

// 存到手机：走酒馆自己导出文件那一套（TauriTavern 在安卓上存进「下载」，存完自己弹提示说存哪了）；
// 那一套加载不到时（比如电脑浏览器里的老版酒馆）退回浏览器下载。手机上复制图片到剪贴板没用，2026-10-02 换掉了复制
async function saveImage(src) {
    const blob = await (await fetch(src)).blob();
    const ext = (blob.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
    const name = `酒馆配图-${Date.now()}.${ext}`;
    try {
        const { download } = await import('../../../utils.js');
        await download(blob, name, blob.type || 'image/png', { throwOnFailure: true });
        return;
    } catch (error) {
        console.warn('[酒馆拓展] 酒馆自带的导出用不了，改用浏览器下载', error);
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
    toast('success', '图片已保存');
}

// 捕获阶段拦：点图片本身不再弹放大窗口；点「存到手机」存这张
function onChatClickCapture(event) {
    if (!settings().autoImageCleanView) return;
    const tool = event.target.closest?.('.tt-img-save');
    const onImage = event.target.closest?.('.mes_img');
    if (!tool && !onImage) return;
    event.stopPropagation();
    event.preventDefault();
    if (!tool) return;
    const { item, img } = mediaOf(tool);
    const src = item?.url || img?.getAttribute('src');
    if (src) saveImage(src).catch((error) => toast('error', '保存失败：' + (error?.message || error)));
}

function watchChatImages() {
    const chat = document.getElementById('chat');
    if (!chat || chatObserver) return !!chat;
    addImageTools(chat);
    chatObserver = new MutationObserver((records) => {
        for (const r of records) r.addedNodes.forEach((n) => n.nodeType === 1 && addImageTools(n.matches?.('.mes_img_container') ? n.parentElement : n));
    });
    chatObserver.observe(chat, { childList: true, subtree: true });
    document.addEventListener('click', onChatClickCapture, true);
    return true;
}

// ---------------------------------------------------------------- 设置界面

function settingsHtml() {
    return `
<div id="${SETTINGS_ID}" class="tt-autoimg">
  <div class="inline-drawer">
    <div class="inline-drawer-toggle inline-drawer-header">
      <b>自动配图</b>
      <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
    </div>
    <div class="inline-drawer-content">
      <div class="tt-tip-row"><label class="checkbox_label tt-hold-check"><input type="checkbox" id="tt-autoimg-on"> <span>出图（开着每条正文自动配一张图）</span></label>${tip('出图只有这一个开关，跟魔法棒「出图」里那个是同一个。开着：主模型每写完一条正文，交给下面选的模型规划一张图，再用「图像生成」画好贴到这条正文末尾，也能手动补。关着：什么图都不出，也不弹连不上电脑的红框。手机上勾选框要按住半秒才会变，防手滑。')}</div>
      <div class="tt-tip-row"><label class="checkbox_label tt-hold-check"><input type="checkbox" id="tt-autoimg-portrait"> <span>新角色补一张定妆照</span></label>${tip('新角色出场后补画一张定妆照。不进聊天，在左下角魔法棒「看定妆照」里看，长相也在那里改。')}</div>
      <div class="tt-tip-row"><label class="checkbox_label tt-hold-check"><input type="checkbox" id="tt-autoimg-quiet"> <span>画图时不弹提示</span></label>${tip('画图时酒馆会一直挂着一条「正在生成图像…」，挡着看正文。勾上就不弹它，出错的红色提示照样弹。')}</div>
      <div class="tt-tip-row"><label class="checkbox_label tt-hold-check"><input type="checkbox" id="tt-autoimg-clean"> <span>图铺满气泡</span></label>${tip('聊天里的图铺满气泡宽度，点图不放大，图上只留右上角一个「存到手机」按钮。')}</div>
      <div class="tt-tip-row"><label for="tt-autoimg-profile">用哪个模型写提示词</label>${tip('', 'tt-autoimg-hint')}</div>
      <select id="tt-autoimg-profile" class="text_pole"></select>
      <small id="tt-autoimg-empty" hidden>还没有能选的模型：先在「API 连接」里连上 DeepSeek，存成连接配置文件或模型</small>
      <div class="tt-prompt-editor"></div>
      <div class="flex-container">
        <div id="tt-autoimg-now" class="menu_button">给最后一条补张图</div>
      </div>
    </div>
  </div>
</div>`;
}

function renderCastInto(box) {
    if (!box) return;
    // 重绘前记下各角色输入框里还没提交的字与当前光标，避免后台定妆照画完刷新时冲掉正在打的字
    const drafts = new Map();
    let focusedName = '';
    let focusedSel = '';
    let selStart = null;
    let selEnd = null;
    box.querySelectorAll('.tt-cast-row').forEach((row) => {
        const n = row.dataset.name;
        if (!n) return;
        const askEl = row.querySelector('.tt-cast-ask');
        const lookEl = row.querySelector('.tt-cast-look');
        if (document.activeElement === askEl) {
            focusedName = n; focusedSel = '.tt-cast-ask';
            selStart = askEl.selectionStart; selEnd = askEl.selectionEnd;
        } else if (document.activeElement === lookEl) {
            focusedName = n; focusedSel = '.tt-cast-look';
            selStart = lookEl.selectionStart; selEnd = lookEl.selectionEnd;
        }
        drafts.set(n, {
            ask: askEl ? askEl.value : '',
            lookEditing: document.activeElement === lookEl ? lookEl.value : null,
        });
    });

    const entries = Object.entries(cast());
    if (!entries.length) {
        box.innerHTML = '<small class="tt-em-empty">还没有定好长相的角色。配第一张图时会自动建，也可以点上面「＋ 新加角色定妆照」先建。</small>';
        return;
    }
    box.innerHTML = entries.map(([name, c]) => `
<div class="tt-cast-row" data-name="${esc(name)}">
  <div class="tt-cast-head">${c.portrait ? `<img src="${esc(c.portrait)}" alt="">` : ''}<b>${esc(name)}</b></div>
  <textarea class="text_pole tt-cast-look" rows="3">${esc(c.look)}</textarea>
  <small class="tt-cast-dress">定妆照衣服：${c.outfit ? esc([c.outfit, c.setting].filter(Boolean).join('｜')) : '没定，每次按这张卡的年代换一套'}</small>
  <input class="text_pole tt-cast-ask" placeholder="输中文跟写词额外模型对话改长相或衣服（如：熟女一点、短发栗色、穿现代OL装；写「衣服随便」就每次换）">
  <div class="flex-container">
    <div class="menu_button tt-cast-redo">按这个改，再出一张定妆照</div>
    <div class="menu_button tt-cast-del">删掉这个角色</div>
  </div>
</div>`).join('');

    box.querySelectorAll('.tt-cast-row').forEach((row) => {
        const n = row.dataset.name;
        const d = drafts.get(n);
        if (!d) return;
        const askEl = row.querySelector('.tt-cast-ask');
        if (askEl && d.ask) askEl.value = d.ask;
        const lookEl = row.querySelector('.tt-cast-look');
        if (lookEl && d.lookEditing !== null) lookEl.value = d.lookEditing;
    });
    if (focusedName && focusedSel) {
        const target = [...box.querySelectorAll('.tt-cast-row')].find((r) => r.dataset.name === focusedName)?.querySelector(focusedSel);
        if (target) {
            target.focus();
            try { if (selStart !== null) target.setSelectionRange(selStart, selEnd); } catch { /* ignore */ }
        }
    }
}

function renderCast() {
    renderCastInto(castPanel?.querySelector('#tt-autoimg-cast'));
    if (unifiedBox?.isConnected) renderCastInto(unifiedBox.querySelector('.tt-cast-list'));
}

async function onCastClick(event) {
    const row = event.target.closest('.tt-cast-row');
    if (!row) return;
    const name = row.dataset.name;
    if (event.target.closest('.tt-cast-del')) {
        // 删东西一律先问（v1.16.5）：这一行连定妆照一起没了，手滑点到找不回来
        if (!await confirmPopup(`删掉「${name}」？这个角色的长相和定妆照都会没了。`)) return;
        delete cast()[name];
        await saveCast();
        return;
    }
    if (event.target.closest('.tt-cast-redo')) {
        const askInput = row.querySelector('.tt-cast-ask');
        const ask = askInput.value.trim();
        if (!ask) { toast('info', '先在中文输入框里写一句想怎么改'); return; }
        askInput.value = '';
        toast('info', `开始改「${name}」，大约一分钟出新定妆照`);
        enqueue(() => reviseLook(name, ask), '改长相');
    }
}

function onCastChange(event) {
    const area = event.target.closest('.tt-cast-look');
    if (!area) return;
    const name = area.closest('.tt-cast-row')?.dataset.name;
    const entry = cast()[name];
    if (!entry) return;
    entry.look = cleanTags(area.value) || entry.look;
    saveCast();
}

function fillProfileSelect(select, empty) {
    if (!select) return;
    const s = settings();
    const list = profiles();
    // 列表没变就不动它：手机上一按下就重写选项，原生下拉可能弹不出来
    const sig = list.map((p) => p.group + p.id + '=>' + p.name).join(' ;; ');
    if (select.dataset.sig !== sig || !select.options.length) {
        select.dataset.sig = sig;
        const groups = ['连接配置文件', '模型'].map((g) => {
            const items = list.filter((p) => p.group === g);
            return items.length ? `<optgroup label="${g}">` + items.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('') + '</optgroup>' : '';
        });
        select.innerHTML = '<option value="">（未选）</option>' + groups.join('');
    }
    select.value = list.some((p) => p.id === s.autoImageProfile) ? s.autoImageProfile : '';
    if (empty) empty.hidden = !!list.length;
}

function fillProfiles() {
    fillProfileSelect(document.getElementById('tt-autoimg-profile'), document.getElementById('tt-autoimg-empty'));
    const hint = document.getElementById('tt-autoimg-hint');
    if (hint) hint.dataset.tip = '选一个便宜的模型（比如 DeepSeek），它读正文、写画图用的提示词。「连接配置文件」和「模型」两类都能选，跟「API 连接」页那个下拉框是同一批。';
    if (unifiedBox?.isConnected) {
        fillProfileSelect(unifiedBox.querySelector('.tt-em-profile-select'), unifiedBox.querySelector('.tt-em-profile-empty'));
        unifiedBox.ttRefreshToolbar?.();
    }
}

// 改提示词那一块：扩展设置里一份，魔法棒弹窗里一份，两边改的是同一份设置
const promptEditors = new Set();
const WAND_ID = 'tt-autoimg-wand';

async function confirmPopup(text) {
    const context = ctx();
    if (context?.callGenericPopup && context?.POPUP_TYPE?.CONFIRM !== undefined) return !!(await context.callGenericPopup(text, context.POPUP_TYPE.CONFIRM));
    return globalThis.confirm(text);
}

// 提示词改了还没保存时问一句：'save' 保存 / 'drop' 不要了 / null 关掉这句话＝先不走，接着改
async function askUnsaved() {
    const context = ctx();
    const text = '这套的提示词改了还没保存。';
    if (!context?.callGenericPopup || context?.POPUP_TYPE?.CONFIRM === undefined) return globalThis.confirm(text + '\n点「确定」保存，点「取消」不要了') ? 'save' : 'drop';
    const result = await context.callGenericPopup(text, context.POPUP_TYPE.CONFIRM, '', { okButton: '保存', cancelButton: '不要了' });
    if (result === 1) return 'save';
    if (result === 0) return 'drop';
    return null;
}

// 风格列表：内置的（没被删的）+ 自己加的，按用户拖出来的顺序；顺序里没有的（新加的）接在最后。
// 用户 2026-10-02：常用的拖到下面（离手指近），不常用的放上面。序号按位置现排，不写死在名字里
const shortName = (name) => String(name).replace(/^[①-⑳]\s*/, '');

function presetList(s) {
    const hidden = new Set(s.autoImageHiddenPresets || []);
    const all = [...PRESETS.filter((p) => !hidden.has(p.id)), ...s.autoImageCustomPresets];
    const byId = new Map(all.map((p) => [p.id, p]));
    const order = Array.isArray(s.autoImagePresetOrder) ? s.autoImagePresetOrder : [];
    const out = order.filter((id) => byId.has(id)).map((id) => byId.get(id));
    for (const p of all) if (!out.includes(p)) out.push(p);
    return out;
}

async function askName(title, value) {
    const context = ctx();
    return context?.callGenericPopup && context?.POPUP_TYPE?.INPUT !== undefined
        ? await context.callGenericPopup(title, context.POPUP_TYPE.INPUT, value)
        : globalThis.prompt(title, value);
}

// 提示词要点「保存」才算数（v1.16.5）。以前边打边存，用户看不出存没存：「我都不知道我是写进去是保存还是写进去是取消」。
// 改了没保存就换风格、新加一套、关窗口，先问一句保存还是不要了
function bindPromptEditor(root) {
    if (!root) return null;
    root.innerHTML = `
  <div class="tt-tip-row"><label>提示词风格</label>${tip('点一下换上这套。按住右边 ≡ 上下拖排顺序，常用的拖到下面。扩展自带的那几套删了也能找回。')}</div>
  <div class="tt-pe-list"></div>
  <div class="flex-container">
    <div class="menu_button tt-pe-add">＋ 新加一套（空白的）</div>
    <div class="menu_button tt-pe-del">删掉这套</div>
  </div>
  <small class="tt-pe-restore"></small>
  <div class="tt-tip-row"><label>这套的提示词</label><span class="tt-pe-dirty" hidden>● 没保存</span>${tip('英文写的，可以改；开头要它回 JSON 的那几行别动。改完点「保存」才算数，换风格、更新扩展都不会动它。「取消」改回上次保存的样子。')}</div>
  <textarea class="text_pole tt-pe-text" rows="8"></textarea>
  <div class="flex-container">
    <div class="menu_button tt-pe-save">保存</div>
    <div class="menu_button tt-pe-cancel">取消</div>
  </div>
  <div class="flex-container">
    <div class="menu_button tt-pe-copy">复制一套</div>
    <div class="menu_button tt-pe-latest">恢复原版</div>
  </div>`;
    const list = root.querySelector('.tt-pe-list');
    const prompt = root.querySelector('.tt-pe-text');
    const restore = root.querySelector('.tt-pe-restore');
    const dirtyMark = root.querySelector('.tt-pe-dirty');
    const isDirty = () => prompt.value.trim() !== String(settings().autoImagePrompt).trim();
    const showDirty = () => { dirtyMark.hidden = !isDirty(); };
    let keepText = false; // 只是列表变了（拖动、找回），输入框里还没保存的字留着
    const fill = () => {
        const cur = settings();
        list.innerHTML = presetList(cur).map((p, i) => {
            const on = p.id === cur.autoImagePresetId;
            return `
<div class="tt-pe-item${on ? ' active' : ''}" data-id="${esc(p.id)}">
  <span class="tt-pe-num">${i + 1}</span><span class="tt-pe-name">${esc(shortName(p.name))}</span>${on ? '<span class="tt-pe-on">✓ 正在用</span>' : ''}<span class="tt-pe-grip fa-solid fa-grip-lines" title="按住上下拖"></span>
</div>`;
        }).join('');
        const hiddenCount = (cur.autoImageHiddenPresets || []).length;
        restore.textContent = hiddenCount ? `找回删掉的 ${hiddenCount} 套` : '';
        restore.hidden = !hiddenCount;
        if (!(keepText && isDirty())) prompt.value = cur.autoImagePrompt;
        keepText = false;
        showDirty();
    };
    const fillAll = () => promptEditors.forEach((e) => e.fill());
    const saveText = () => {
        const text = prompt.value.trim();
        if (!text) { toast('info', '提示词是空的，没保存'); return false; }
        const cur = settings();
        cur.autoImagePrompt = text;
        const mine = cur.autoImageCustomPresets.find((p) => p.id === cur.autoImagePresetId);
        if (mine) mine.text = text;
        else cur.autoImageMyTexts[cur.autoImagePresetId] = text;
        save();
        fillAll();
        return true;
    };
    const discard = () => {
        prompt.value = settings().autoImagePrompt;
        showDirty();
    };
    // 要离开这套之前：没改过直接走；改过了问一句。返回 false 就是不走了
    const leave = async () => {
        if (!isDirty()) return true;
        const answer = await askUnsaved();
        if (answer === 'save') return saveText();
        if (answer === 'drop') { discard(); return true; }
        return false;
    };
    const choose = (id) => {
        const cur = settings();
        if (!presetById(id, cur)) return;
        cur.autoImagePresetId = id;
        cur.autoImagePrompt = presetText(id, cur);
        save();
        fillAll();
    };
    const editor = { fill, isDirty, leave };
    promptEditors.add(editor);
    fill();

    list.addEventListener('click', async (event) => {
        if (event.target.closest('.tt-pe-grip')) return;
        const row = event.target.closest('.tt-pe-item');
        if (!row || row.dataset.id === settings().autoImagePresetId) return;
        if (await leave()) choose(row.dataset.id);
    });
    // 按住 ≡ 拖：只挪这个列表自己的行，松手时按新顺序存
    list.addEventListener('pointerdown', (event) => {
        const grip = event.target.closest('.tt-pe-grip');
        if (!grip) return;
        const row = grip.closest('.tt-pe-item');
        event.preventDefault();
        try { grip.setPointerCapture(event.pointerId); } catch { /* 有的设备抓不住，照样能拖 */ }
        row.classList.add('dragging');
        const move = (ev) => {
            const others = [...list.querySelectorAll('.tt-pe-item')].filter((r) => r !== row);
            const before = others.find((r) => { const b = r.getBoundingClientRect(); return ev.clientY < b.top + b.height / 2; }) || null;
            if (before ? row.nextElementSibling !== before : list.lastElementChild !== row) list.insertBefore(row, before);
        };
        const up = () => {
            grip.removeEventListener('pointermove', move);
            grip.removeEventListener('pointerup', up);
            grip.removeEventListener('pointercancel', up);
            row.classList.remove('dragging');
            settings().autoImagePresetOrder = [...list.querySelectorAll('.tt-pe-item')].map((r) => r.dataset.id);
            save();
            keepText = true;
            fillAll();
        };
        grip.addEventListener('pointermove', move);
        grip.addEventListener('pointerup', up);
        grip.addEventListener('pointercancel', up);
    });
    prompt.addEventListener('input', showDirty);
    root.querySelector('.tt-pe-save').addEventListener('click', () => {
        if (!isDirty()) { toast('info', '没改动，不用保存'); return; }
        if (saveText()) toast('success', '保存好了');
    });
    root.querySelector('.tt-pe-cancel').addEventListener('click', () => {
        if (!isDirty()) return;
        discard();
        toast('info', '改回上次保存的样子了');
    });
    // ＋ 新加：从空白模板起一套，名字默认「我的套装 N」，加完切过去直接写
    root.querySelector('.tt-pe-add').addEventListener('click', async () => {
        if (!await leave()) return;
        const cur = settings();
        const name = await askName('给新的这套起个名字', `我的套装 ${cur.autoImageCustomPresets.length + 1}`);
        if (typeof name !== 'string' || !name.trim()) return;
        const preset = { id: 'c' + Date.now(), name: name.trim(), text: BLANK_TEXT };
        cur.autoImageCustomPresets.push(preset);
        choose(preset.id);
        prompt.focus();
        toast('success', `加好了：${preset.name}。在下面写这套的提示词，写完点保存`);
    });
    root.querySelector('.tt-pe-latest').addEventListener('click', async () => {
        const cur = settings();
        const builtIn = PRESETS.find((p) => p.id === cur.autoImagePresetId);
        if (!builtIn) { toast('info', '自己加的这套没有原版'); return; }
        if (cur.autoImageMyTexts[builtIn.id] === builtIn.text && !isDirty()) { toast('info', '这套已经是原版了'); return; }
        if (!await confirmPopup(`把「${shortName(builtIn.name)}」恢复成原版？你在这套上改的会没了。`)) return;
        cur.autoImageMyTexts[builtIn.id] = builtIn.text;
        cur.autoImagePrompt = builtIn.text;
        prompt.value = builtIn.text;
        save();
        fillAll();
        toast('success', `「${shortName(builtIn.name)}」恢复成原版了`);
    });
    // 复制一套：把输入框里现在的提示词（改了没保存的也算）抄成新的一套，原来那套不动
    root.querySelector('.tt-pe-copy').addEventListener('click', async () => {
        const cur = settings();
        const from = presetById(cur.autoImagePresetId, cur);
        const name = await askName('给复制出来的这套起个名字', `${shortName(from?.name || '我的套装')} 复制`);
        if (typeof name !== 'string' || !name.trim()) return;
        const text = prompt.value.trim() || cur.autoImagePrompt;
        const preset = { id: 'c' + Date.now(), name: name.trim(), text };
        cur.autoImageCustomPresets.push(preset);
        prompt.value = cur.autoImagePrompt; // 原来那套没保存的改动跟着搬走了，不再算原来那套的
        choose(preset.id);
        toast('success', `复制好了：${preset.name}`);
    });
    // 删掉：自己加的直接删；内置的只是藏起来（扩展里还带着它），下面能找回
    root.querySelector('.tt-pe-del').addEventListener('click', async () => {
        const cur = settings();
        const id = cur.autoImagePresetId;
        if (presetList(cur).length <= 1) { toast('info', '至少留一套'); return; }
        const preset = presetById(id, cur);
        if (!await confirmPopup(`删掉「${shortName(preset?.name || id)}」？`)) return;
        const i = cur.autoImageCustomPresets.findIndex((p) => p.id === id);
        if (i >= 0) cur.autoImageCustomPresets.splice(i, 1);
        else cur.autoImageHiddenPresets = [...new Set([...(cur.autoImageHiddenPresets || []), id])];
        prompt.value = cur.autoImagePrompt; // 这套都删了，没保存的改动一起作废
        choose(presetList(cur)[0].id);
        toast('success', `删掉了：${shortName(preset?.name || id)}`);
    });
    restore.addEventListener('click', () => {
        settings().autoImageHiddenPresets = [];
        save();
        keepText = true;
        fillAll();
    });
    return editor;
}

// 弹窗关之前：里面的提示词改了没保存就问一句，点到外面关掉那句话就先不关
const closingGuard = (editor) => async () => (editor ? await editor.leave() : true);

// 左下角魔法棒菜单里的「改配图提示词」，点开弹窗直接改，不用去翻扩展设置
async function openPromptPopup() {
    const context = ctx();
    if (!context?.callGenericPopup) { toast('info', '弹不出窗口，去扩展设置「自动配图」最下面改'); return; }
    const box = document.createElement('div');
    box.className = 'tt-prompt-popup';
    box.innerHTML = '<h3>改配图提示词</h3><div class="tt-prompt-editor"></div>';
    const editor = bindPromptEditor(box.querySelector('.tt-prompt-editor'));
    try {
        await context.callGenericPopup(box, context.POPUP_TYPE.TEXT, '', { wide: true, large: true, okButton: '关闭', allowVerticalScrolling: true, onClosing: closingGuard(editor) });
    } finally {
        promptEditors.delete(editor);
    }
}

// 魔法棒「看定妆照」：角色长相档案只放在这个弹窗里，一张角色卡一套
let castPanel = null;

function getCastPanel() {
    if (castPanel) return castPanel;
    castPanel = document.createElement('div');
    castPanel.className = 'tt-autoimg tt-cast-popup';
    castPanel.innerHTML = `<h3 class="tt-tip-row">看定妆照 ${tip('这张角色卡里每个角色的脸、发型、身材定在这里，之后每张图都照这个画，衣服动作随剧情变。新开聊天也是这一套。英文可以直接改，也可以在「想怎么改」里写中文。')}</h3><div id="tt-autoimg-cast"></div>`;
    const box = castPanel.querySelector('#tt-autoimg-cast');
    box.addEventListener('click', onCastClick);
    box.addEventListener('change', onCastChange);
    return castPanel;
}

export async function openCastPopup() {
    const context = ctx();
    if (!context?.callGenericPopup) { toast('info', '弹不出窗口'); return; }
    const panel = getCastPanel();
    renderCast();
    await context.callGenericPopup(panel, context.POPUP_TYPE.TEXT, '', { wide: true, large: true, okButton: '关闭', allowVerticalScrolling: true });
}

// 魔法棒「自动配图设置」：把扩展页「自动配图」那块内容借到弹窗里，关了再放回去（同一份，不重复绑定）
let settingsEditor = null;

async function openSettingsPopup() {
    const context = ctx();
    const content = document.querySelector(`#${SETTINGS_ID} .inline-drawer-content`);
    if (!context?.callGenericPopup || !content) { toast('info', '弹不出窗口，去扩展页「自动配图」里改'); return; }
    const home = content.parentElement;
    const next = content.nextSibling;
    const display = content.style.display;
    const box = document.createElement('div');
    box.className = 'tt-autoimg tt-settings-popup';
    box.innerHTML = '<h3>自动配图设置</h3>';
    content.style.display = 'block';
    box.append(content);
    fillProfiles();
    try {
        await context.callGenericPopup(box, context.POPUP_TYPE.TEXT, '', { wide: true, large: true, okButton: '关闭', allowVerticalScrolling: true, onClosing: closingGuard(settingsEditor) });
    } finally {
        home.insertBefore(content, next);
        content.style.display = display;
    }
}

// ---------------------------------------------------------------- 出图整合面板（魔法棒「出图」与 ≡ → 额外模型 → 出图 共用）
let openTaocanPopup = null;
export function setTaocanOpener(fn) { openTaocanPopup = fn; }

let unifiedBox = null;

const NEW_ROLE_PROMPT = `You create one adult woman's initial appearance tags and optional portrait outfit for an anime image model that reads Danbooru tags.
You get her name, an optional character card, and the user's Chinese description (which may be empty).
Build her fixed appearance (look): age feel (she is always an adult: young adult woman, woman in her twenties, mature woman, milf and so on), beautiful detailed face, face shape, eye shape and color, skin tone, body (unless described otherwise: large breasts, narrow waist, wide hips, curvy), hair color, hair length and style, and one distinctive mark if fitting.
If the user's description mentions clothes or accessories, put them in outfit; background, place or era in setting; expression, pose or attitude in mood. If not mentioned, leave outfit, setting and mood empty "".
Reply with JSON only, no explanation: {"look": "...", "outfit": "...", "setting": "...", "mood": "..."}. All values are English tags, lowercase, comma-separated. look has no clothing and no expression. Never write lighting or color grading (no warm, dim, dark, moody).`;

async function createCastRole(name, request) {
    const context = ctx();
    const char = context?.characters?.[context?.characterId];
    const parts = [`Name: ${name}`];
    if (char?.description) parts.push(`Character card:\n${plainText(char.description).slice(0, 1200)}`);
    if (char?.scenario) parts.push(`Scenario:\n${plainText(char.scenario).slice(0, 400)}`);
    parts.push(`User description in Chinese: ${request || '(not specified, infer from character card or invent an attractive adult woman)'}`);
    const reply = await askModel(context, [
        { role: 'system', content: NEW_ROLE_PROMPT },
        { role: 'user', content: parts.join('\n\n') },
    ], 3000);
    const json = parseJsonReply(reply);
    const look = cleanTags(json?.look || reply.split('\n').filter((l) => l.includes(',')).sort((a, b) => b.length - a.length)[0] || reply);
    vlog('定妆照', `新加「${name}」\n你写的：${request || '（留空，按角色卡生成）'}\n生成长相：${look}｜衣服 ${json?.outfit || ''}｜背景 ${json?.setting || ''}｜神态 ${json?.mood || ''}`);
    if (look.split(',').length < 3) throw new Error('生成角色长相没成功：' + reply.slice(0, 80));
    const entry = cast()[name] = {
        look,
        portrait: '',
        outfit: cleanTags(json?.outfit || ''),
        setting: cleanTags(json?.setting || ''),
        mood: cleanTags(json?.mood || ''),
    };
    await saveCast();
    const url = await draw(context, portraitPrompt(entry.look, await portraitDress(context, name, entry)), true);
    if (url && cast()[name]) {
        cast()[name].portrait = url;
        await saveCast();
        toast('success', `「${name}」的定妆照画好了`);
    }
}

function lastStoryId() {
    const chat = ctx()?.chat || [];
    let id = chat.length - 1;
    while (id >= 0 && (chat[id]?.is_user || chat[id]?.is_system)) id--;
    return id;
}

function drawLast() {
    const id = lastStoryId();
    if (id < 0) { toast('info', '这个聊天里还没有正文'); return; }
    toast('info', '开始配图，大约一分钟');
    enqueue(() => drawAndAttachForce(id), '手动配图');
}

function collectChatPics(limit = 24) {
    const chat = ctx()?.chat || [];
    const pics = [];
    for (let i = chat.length - 1; i >= 0 && pics.length < limit; i--) {
        const media = chat[i]?.extra?.media;
        if (!Array.isArray(media) || !media.length) continue;
        for (let j = media.length - 1; j >= 0 && pics.length < limit; j--) {
            const m = media[j];
            if (m?.url && (!m.type || m.type === 'image')) {
                pics.push({ floor: i, src: m.url });
            }
        }
    }
    return pics;
}

function renderChatPicsInto(box) {
    if (!box) return;
    const pics = collectChatPics(24);
    if (!pics.length) {
        box.innerHTML = '<small class="tt-em-empty">当前聊天还没有生成过配图</small>';
        return;
    }
    box.innerHTML = pics.map((p) => `
<div class="tt-em-pic" data-floor="${p.floor}">
  <img src="${esc(p.src)}" alt="第 ${p.floor} 楼" loading="lazy">
  <div class="tt-em-pic-meta">
    <span class="tt-em-pic-floor">第 ${p.floor} 楼</span>
    <button type="button" class="menu_button tt-em-pic-save" data-src="${esc(p.src)}">存到手机</button>
  </div>
</div>`).join('');
}

function renderUnifiedChatPics() {
    if (unifiedBox?.isConnected) renderChatPicsInto(unifiedBox.querySelector('.tt-em-chatpics'));
}

export async function openImageUnifiedPopup(opts = {}) {
    const context = ctx();
    if (!context?.callGenericPopup) { toast('info', '弹不出窗口'); return; }

    const box = document.createElement('div');
    box.className = 'tt-autoimg tt-em-popup tt-img-unified';
    const hasBack = typeof opts?.onBack === 'function';

    box.innerHTML = `
<div class="tt-em-head tt-tip-row">
  ${hasBack ? '<button type="button" class="menu_button tt-em-back">‹ 返回</button>' : ''}
  <h3>出图</h3>${tip('这里集中管自动配图、写词额外模型、提示词风格、角色定妆照和本局配图预览。开着「出图」时每条新正文自动配一张；关着时平时不出图也不弹连不上电脑的红框，点「补画最后一条」或改定妆照仍能单画。')}
</div>
<div class="tt-em-toolbar"></div>
<div class="tt-em-drawer" hidden>
  <div class="tt-tip-row"><label>写画图词的模型</label>${tip('选一个便宜快速的模型（比如 DeepSeek），它读正文、写画图用的英文提示词，不会切换你当前聊天的主连接。「连接配置文件」和「模型」两类都能选。')}</div>
  <select class="text_pole tt-em-profile-select"></select>
  <small class="tt-em-profile-empty" hidden>还没有能选的模型：先在「API 连接」里连上 DeepSeek，存成连接配置文件或模型</small>
  <div class="tt-tip-row"><label class="checkbox_label tt-hold-check"><input type="checkbox" class="tt-em-chk-portrait"> <span>新角色补定妆照</span></label>${tip('新角色第一次出场后自动补画一张定妆照，不贴进聊天，直接显示在下面「模特 · 定妆照」里。手机上按住半秒才切换，防手滑。')}</div>
  <div class="tt-tip-row"><label class="checkbox_label tt-hold-check"><input type="checkbox" class="tt-em-chk-quiet"> <span>画图不弹提示</span></label>${tip('画图时酒馆会一直挂着一条「正在生成图像…」，挡着看正文。勾上就不弹它，出错的红色提示照样弹。')}</div>
  <div class="tt-tip-row"><label class="checkbox_label tt-hold-check"><input type="checkbox" class="tt-em-chk-clean"> <span>图铺满气泡</span></label>${tip('聊天里的图铺满气泡宽度，点图不放大，图上只留右上角一个「存到手机」按钮。')}</div>
</div>
<hr class="tt-em-sep">
<div class="tt-em-section tt-em-cast-sec">
  <div class="tt-em-sec-head tt-tip-row">
    <h4>模特 · 定妆照</h4>${tip('这张角色卡里每个角色的脸、发型、身材定在这里，之后每张配图都照这个画，新开聊天也是这一套。英文标签可直接改，也能在中文框里跟写词额外模型对话改长相或换定妆照衣服。')}
    <button type="button" class="menu_button tt-em-chip tt-cast-add-btn">＋ 新加角色定妆照</button>
  </div>
  <div class="tt-cast-add-form" hidden>
    <input type="text" class="text_pole tt-cast-new-name" placeholder="角色名字（要跟正文里叫的一样，如：林婉茹）">
    <input type="text" class="text_pole tt-cast-new-desc" placeholder="用中文描述外貌和衣服（如：成熟御姐，黑长直，穿素白旗袍；留空则按角色卡生成）">
    <div class="flex-container">
      <button type="button" class="menu_button tt-cast-new-ok">确定</button>
      <button type="button" class="menu_button tt-cast-new-cancel">取消</button>
    </div>
  </div>
  <div class="tt-cast-list"></div>
</div>
<div class="tt-em-section tt-em-pics-sec">
  <div class="tt-em-sec-head tt-tip-row">
    <h4>当前聊天配图预览</h4>
  </div>
  <div class="tt-em-chatpics"></div>
</div>`;

    const toolbar = box.querySelector('.tt-em-toolbar');
    const drawer = box.querySelector('.tt-em-drawer');
    const profileSelect = box.querySelector('.tt-em-profile-select');
    const profileEmpty = box.querySelector('.tt-em-profile-empty');
    const chkPortrait = box.querySelector('.tt-em-chk-portrait');
    const chkQuiet = box.querySelector('.tt-em-chk-quiet');
    const chkClean = box.querySelector('.tt-em-chk-clean');
    const addForm = box.querySelector('.tt-cast-add-form');
    const newNameInput = box.querySelector('.tt-cast-new-name');
    const newDescInput = box.querySelector('.tt-cast-new-desc');
    const castList = box.querySelector('.tt-cast-list');
    const chatPics = box.querySelector('.tt-em-chatpics');

    const closeThisDialog = () => {
        const dlg = box.closest('dialog');
        const ok = dlg?.querySelector('.popup-button-ok') || box.parentElement?.querySelector('.popup-button-ok');
        if (ok) ok.click();
        else dlg?.close?.();
    };

    const renderToolbar = () => {
        const s = settings();
        const on = !!s.autoImageEnabled;
        const modelText = currentProfileName(s) || '未选';
        const presetShort = shortName(presetById(s.autoImagePresetId, s)?.name || '默认');
        toolbar.innerHTML = [
            `<button type="button" class="menu_button tt-em-chip${on ? ' is-on' : ''}" data-act="toggle">出图：${on ? '开' : '关'}</button>`,
            `<button type="button" class="menu_button tt-em-chip${!drawer.hidden ? ' is-on' : ''}" data-act="model">写词模型：${esc(modelText)}</button>`,
            `<button type="button" class="menu_button tt-em-chip" data-act="prompt">提示词风格：${esc(presetShort)}</button>`,
            `<button type="button" class="menu_button tt-em-chip" data-act="taocan">电脑套餐与图库</button>`,
            `<button type="button" class="menu_button tt-em-chip" data-act="last">补画最后一条</button>`,
            `<button type="button" class="menu_button tt-em-chip" data-act="sd">酒馆自带画图</button>`,
        ].join('');
    };

    const syncDrawerValues = () => {
        const s = settings();
        fillProfileSelect(profileSelect, profileEmpty);
        chkPortrait.checked = !!s.autoImagePortrait;
        chkQuiet.checked = !!s.autoImageQuietToast;
        chkClean.checked = !!s.autoImageCleanView;
    };

    box.ttRefreshToolbar = renderToolbar;
    syncDrawerValues();
    renderToolbar();
    renderCastInto(castList);
    renderChatPicsInto(chatPics);

    if (hasBack) {
        box.querySelector('.tt-em-back')?.addEventListener('click', () => {
            closeThisDialog();
            setTimeout(() => opts.onBack(), 250);
        });
    }

    toolbar.addEventListener('click', async (event) => {
        const chip = event.target.closest?.('.tt-em-chip');
        if (!chip) return;
        const act = chip.dataset.act;
        if (act === 'toggle') {
            const s = settings();
            s.autoImageEnabled = !s.autoImageEnabled;
            if (!s.autoImageEnabled) latestJob++;
            save();
            syncToggleUi();
            vlog('配图', `出图开关 → ${s.autoImageEnabled ? '开' : '关'}（出图整合面板）`);
            renderToolbar();
        } else if (act === 'model') {
            drawer.hidden = !drawer.hidden;
            if (!drawer.hidden) syncDrawerValues();
            renderToolbar();
        } else if (act === 'prompt') {
            await openPromptPopup();
            renderToolbar();
        } else if (act === 'taocan') {
            if (!openTaocanPopup) { toast('info', '电脑套餐面板还没加载好，稍后再试'); return; }
            await openTaocanPopup();
        } else if (act === 'last') {
            const id = lastStoryId();
            if (id < 0) { toast('info', '这个聊天里还没有正文'); return; }
            toast('info', '开始配图，大约一分钟');
            enqueue(() => drawAndAttachForce(id), '手动配图');
        } else if (act === 'sd') {
            const native = document.getElementById('sd_gen');
            if (!native) { toast('info', '没找到酒馆自带的「生成图片」，先在扩展里打开「图像生成」'); return; }
            closeThisDialog();
            setTimeout(() => native.click(), 350);
        }
    });

    ['focus', 'pointerdown', 'touchstart', 'mousedown'].forEach((name) => {
        profileSelect.addEventListener(name, () => fillProfileSelect(profileSelect, profileEmpty), { passive: true });
    });
    profileSelect.addEventListener('change', () => {
        settings().autoImageProfile = profileSelect.value;
        save();
        const extSelect = document.getElementById('tt-autoimg-profile');
        if (extSelect) extSelect.value = profileSelect.value;
        document.dispatchEvent(new CustomEvent(WAND_REFRESH_EVENT));
        renderToolbar();
    });

    const bindDrawerCheck = (el, key, extId, after) => {
        el.addEventListener('change', () => {
            settings()[key] = !!el.checked;
            save();
            const extBox = document.getElementById(extId);
            if (extBox) extBox.checked = !!el.checked;
            after?.();
        });
    };
    bindDrawerCheck(chkPortrait, 'autoImagePortrait', 'tt-autoimg-portrait');
    bindDrawerCheck(chkQuiet, 'autoImageQuietToast', 'tt-autoimg-quiet', applyQuietToast);
    bindDrawerCheck(chkClean, 'autoImageCleanView', 'tt-autoimg-clean', applyQuietToast);

    box.querySelector('.tt-cast-add-btn').addEventListener('click', () => {
        addForm.hidden = !addForm.hidden;
        if (!addForm.hidden) newNameInput.focus();
    });
    box.querySelector('.tt-cast-new-cancel').addEventListener('click', () => {
        addForm.hidden = true;
    });
    box.querySelector('.tt-cast-new-ok').addEventListener('click', async () => {
        const name = newNameInput.value.trim();
        const desc = newDescInput.value.trim();
        if (!name) { toast('info', '先填一下角色名字'); newNameInput.focus(); return; }
        const s = settings();
        if (!s.autoImageProfile || !profiles().some((p) => p.id === s.autoImageProfile)) {
            drawer.hidden = false;
            syncDrawerValues();
            renderToolbar();
            toast('warning', '先在上面选一个「写词模型」');
            return;
        }
        if (cast()[name] && !await confirmPopup(`「${name}」已经有定妆照了，要按新描述重新建并覆盖吗？`)) return;
        addForm.hidden = true;
        newNameInput.value = '';
        newDescInput.value = '';
        toast('info', `正在给「${name}」生成长相并画第一张定妆照，大约一分钟`);
        enqueue(() => createCastRole(name, desc), '新加定妆照');
    });

    castList.addEventListener('click', onCastClick);
    castList.addEventListener('change', onCastChange);

    chatPics.addEventListener('click', (event) => {
        const btn = event.target.closest?.('.tt-em-pic-save');
        if (!btn) return;
        const src = btn.dataset.src || btn.closest('.tt-em-pic')?.querySelector('img')?.getAttribute('src');
        if (src) saveImage(src).catch((error) => toast('error', '保存失败：' + (error?.message || error)));
    });

    unifiedBox = box;
    try {
        await context.callGenericPopup(box, context.POPUP_TYPE.TEXT, '', { wide: true, large: true, okButton: '关闭', allowVerticalScrolling: true });
    } finally {
        if (unifiedBox === box) unifiedBox = null;
    }
}

async function openHubPopup() {
    return openImageUnifiedPopup();
}

// 本扩展在魔法棒里的项。贴底顺序在 wand-menu.js 的 OWN_WAND 里管
// v1.18.35 起出图只剩这一条；原来那 4 条（改配图提示词、看定妆照、自动配图设置、自动配图开关）的 id 留在 OLD_WAND_IDS 里，挂的时候顺手删掉
const HUB_WAND_ID = 'tt-image-hub-wand';
const OLD_WAND_IDS = [WAND_ID, 'tt-cast-wand', 'tt-autoimg-settings-wand', TOGGLE_WAND_ID];
const WAND_ITEMS = [
    { id: HUB_WAND_ID, icon: 'fa-image', text: '出图', open: openHubPopup },
];

function mountWandItem() {
    const menu = document.getElementById('extensionsMenu');
    if (!menu) return false;
    OLD_WAND_IDS.forEach((id) => document.getElementById(id)?.remove());
    for (const w of WAND_ITEMS) {
        if (document.getElementById(w.id)) continue;
        const item = document.createElement('div');
        item.id = w.id;
        item.className = 'list-group-item flex-container flexGap5 interactable';
        item.tabIndex = 0;
        item.innerHTML = `<div class="fa-solid ${w.icon} extensionsMenuExtensionButton"></div><span>${w.text}</span>`;
        item.addEventListener('click', () => w.open());
        menu.appendChild(item);
        if (w.id === HUB_WAND_ID) syncToggleUi();
    }
    return true;
}

function mount() {
    const host = document.getElementById('extensions_settings2') || document.getElementById('extensions_settings');
    if (!host) return false;
    if (document.getElementById(SETTINGS_ID)) return true;
    host.insertAdjacentHTML('beforeend', settingsHtml());
    const s = settings();
    const bind = (id, key, after) => {
        const box = document.getElementById(id);
        box.checked = !!s[key];
        box.addEventListener('change', () => { settings()[key] = box.checked; save(); after?.(); });
    };
    // 设置里勾了，魔法棒那项跟着变；关掉时排队没画的也不画了
    bind('tt-autoimg-on', 'autoImageEnabled', () => { if (!settings().autoImageEnabled) latestJob++; syncToggleUi(); });
    bind('tt-autoimg-portrait', 'autoImagePortrait');
    bind('tt-autoimg-quiet', 'autoImageQuietToast', applyQuietToast);
    bind('tt-autoimg-clean', 'autoImageCleanView', applyQuietToast);

    const select = document.getElementById('tt-autoimg-profile');
    fillProfiles();
    select.addEventListener('change', () => { settings().autoImageProfile = select.value; save(); });
    // 手机上点下拉框时 focus 不一定先触发，按下就刷一次；连接配置增删改也跟着刷
    ['focus', 'pointerdown', 'touchstart', 'mousedown'].forEach((name) => select.addEventListener(name, fillProfiles, { passive: true }));
    document.querySelector(`#${SETTINGS_ID} .inline-drawer-toggle`)?.addEventListener('click', () => { fillProfiles(); renderCast(); });

    settingsEditor = bindPromptEditor(document.querySelector(`#${SETTINGS_ID} .tt-prompt-editor`));
    document.getElementById('tt-autoimg-now').addEventListener('click', drawLast);
    return true;
}

// v1.18.33 自动配图关着，就挡掉「连不上电脑出图」的红框（用户 10-20：「它不生图的话，就不要老是提醒嘛」）。
// 红框是酒馆自带「图像生成」弹的：来源选了 ComfyUI，一打开酒馆就去问电脑 /object_info 要模型清单，电脑出图没开就报
// 「后端错误 SD request failed … object_info」。只挡这一种，别的报错照常弹；挡下的记进测试日志「配图」。
const SD_DOWN = /SD request failed|object_info/i;
let toastBodyObs = null;
let toastBoxObs = null;

function hushSdToasts(box) {
    if (settings().autoImageEnabled) return;
    for (const el of box.querySelectorAll(':scope > .toast')) {
        const text = el.innerText || el.textContent || '';
        if (!SD_DOWN.test(text)) continue;
        el.remove();
        vlog('配图', `自动配图关着，挡下一条出图连不上的提示：${text.replace(/\s+/g, ' ').slice(0, 200)}`);
    }
}

function watchToasts() {
    const hook = () => {
        const box = document.getElementById('toast-container');
        if (!box || toastBoxObs?.box === box) return;
        toastBoxObs?.disconnect();
        toastBoxObs = new MutationObserver(() => hushSdToasts(box));
        toastBoxObs.box = box;
        toastBoxObs.observe(box, { childList: true });
        hushSdToasts(box);
    };
    hook();
    if (!toastBodyObs && document.body) {
        toastBodyObs = new MutationObserver(hook);
        toastBodyObs.observe(document.body, { childList: true });
    }
}

export function initStoryImage() {
    const context = ctx();
    applyQuietToast();
    watchToasts();
    const types = context?.eventTypes ?? context?.event_types;
    if (context?.eventSource?.on && types) {
        if (!receivedListener && types.MESSAGE_RECEIVED) {
            receivedListener = (id, kind) => onReceived(id, kind);
            context.eventSource.on(types.MESSAGE_RECEIVED, receivedListener);
        }
        if (!profileListener) {
            profileListener = () => fillProfiles();
            PROFILE_EVENTS.forEach((name) => types[name] && context.eventSource.on(types[name], profileListener));
        }
        if (!chatListener && types.CHAT_CHANGED) {
            chatListener = () => { renderCast(); renderUnifiedChatPics(); };
            context.eventSource.on(types.CHAT_CHANGED, chatListener);
        }
    }
    clearInterval(mountTimer);
    const ready = () => mount() & watchChatImages() & mountWandItem();
    if (ready()) return;
    let tries = 0;
    mountTimer = setInterval(() => { if (ready() || ++tries > 60) clearInterval(mountTimer); }, 500);
}

export function cleanupStoryImage() {
    const context = ctx();
    const types = context?.eventTypes ?? context?.event_types;
    const off = (type, fn) => { try { context?.eventSource?.removeListener?.(type, fn); } catch { /* ignore */ } };
    if (types) {
        if (receivedListener) off(types.MESSAGE_RECEIVED, receivedListener);
        if (profileListener) PROFILE_EVENTS.forEach((name) => off(types[name], profileListener));
        if (chatListener) off(types.CHAT_CHANGED, chatListener);
    }
    receivedListener = profileListener = chatListener = null;
    toastBodyObs?.disconnect();
    toastBoxObs?.disconnect();
    toastBodyObs = toastBoxObs = null;
    clearInterval(mountTimer);
    chatObserver?.disconnect();
    chatObserver = null;
    document.removeEventListener('click', onChatClickCapture, true);
    document.querySelectorAll('.tt-img-tools').forEach((el) => el.remove());
    document.getElementById(SETTINGS_ID)?.remove();
    WAND_ITEMS.forEach((w) => document.getElementById(w.id)?.remove());
    castPanel = null;
    unifiedBox = null;
    settingsEditor = null;
    promptEditors.clear();
    document.getElementById(QUIET_STYLE_ID)?.remove();
    document.body?.classList.remove('tt-autoimg-quiet', 'tt-autoimg-clean');
}

// 给电脑上的自测脚本用
export const __test = { attach, markOf, cleanTags, plainText, parsePlan, buildPrompt, packLook, ANIMA36_TEXT, ANIMA36_TEXT_V1, portraitPrompt, parseJsonReply, PORTRAIT_PICK_PROMPT, DEFAULT_PROMPT, REVISE_PROMPT, PRESETS, settings, presetText, cast, getImageSummary, openImageUnifiedPopup, openCastPopup, collectChatPics };
