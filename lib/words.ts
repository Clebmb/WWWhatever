/**
 * words — the left half of a random domain.
 *
 * These are short, common, pronounceable English words: the kind a person or a
 * squatter would actually register. Kept lowercase, ASCII and hyphen-free so a
 * candidate is always a syntactically valid hostname.
 *
 * The list is deliberately broad rather than "brandable": nouns, adjectives and
 * a few verbs, so `dog.com` and `quiet.io` are equally likely. Add to it freely
 * — `randomDomain` only cares that every entry is a safe label.
 */
export const WORDS: readonly string[] = [
  // animals
  'dog', 'cat', 'fox', 'wolf', 'bear', 'lion', 'tiger', 'eagle', 'hawk', 'owl',
  'raven', 'crow', 'deer', 'moose', 'elk', 'hare', 'mouse', 'rat', 'otter', 'seal',
  'whale', 'shark', 'squid', 'crab', 'lobster', 'shrimp', 'frog', 'toad', 'snake', 'lizard',
  'gecko', 'turtle', 'eel', 'trout', 'salmon', 'bass', 'carp', 'moth', 'beetle', 'ant',
  'bee', 'wasp', 'spider', 'scorpion', 'worm', 'snail', 'slug', 'duck', 'goose', 'swan',
  'heron', 'crane', 'stork', 'finch', 'robin', 'sparrow', 'falcon', 'parrot', 'pigeon', 'llama',
  'alpaca', 'camel', 'zebra', 'horse', 'pony', 'donkey', 'goat', 'sheep', 'lamb', 'cow',
  'bull', 'pig', 'boar', 'hen', 'rooster', 'chick', 'badger', 'ferret', 'weasel', 'mole',

  // nature
  'river', 'lake', 'pond', 'creek', 'brook', 'ocean', 'sea', 'bay', 'gulf', 'reef',
  'island', 'beach', 'dune', 'cliff', 'cave', 'valley', 'meadow', 'field', 'forest', 'woods',
  'grove', 'thicket', 'marsh', 'bog', 'swamp', 'glade', 'hill', 'ridge', 'peak', 'summit',
  'mountain', 'canyon', 'gorge', 'desert', 'oasis', 'tundra', 'glacier', 'iceberg', 'snow', 'rain',
  'storm', 'thunder', 'lightning', 'cloud', 'fog', 'mist', 'frost', 'dew', 'wind', 'breeze',
  'gale', 'tide', 'wave', 'current', 'spring', 'geyser', 'volcano', 'lava', 'ash', 'ember',
  'flame', 'fire', 'smoke', 'dust', 'sand', 'stone', 'rock', 'boulder', 'pebble', 'clay',
  'iron', 'copper', 'silver', 'gold', 'bronze', 'steel', 'glass', 'crystal', 'amber', 'jade',

  // plants
  'tree', 'oak', 'pine', 'cedar', 'birch', 'maple', 'willow', 'aspen', 'elm', 'ash',
  'fern', 'moss', 'ivy', 'vine', 'thorn', 'bramble', 'reed', 'cattail', 'lotus', 'lily',
  'rose', 'tulip', 'daisy', 'orchid', 'poppy', 'clover', 'thistle', 'dandelion', 'sunflower', 'mushroom',
  'fungus', 'lichen', 'seed', 'sprout', 'root', 'branch', 'leaf', 'petal', 'pollen', 'nectar',

  // sky & space
  'star', 'moon', 'sun', 'comet', 'meteor', 'planet', 'orbit', 'nova', 'cosmos', 'galaxy',
  'nebula', 'aurora', 'eclipse', 'zenith', 'horizon', 'twilight', 'dawn', 'dusk', 'noon', 'midnight',

  // places & structures
  'house', 'home', 'hut', 'cabin', 'lodge', 'castle', 'tower', 'spire', 'bridge', 'gate',
  'wall', 'fence', 'yard', 'garden', 'porch', 'attic', 'cellar', 'kitchen', 'library', 'studio',
  'workshop', 'garage', 'barn', 'silo', 'mill', 'forge', 'factory', 'warehouse', 'market', 'shop',
  'store', 'cafe', 'diner', 'tavern', 'inn', 'hotel', 'hostel', 'temple', 'shrine', 'chapel',
  'museum', 'gallery', 'theater', 'cinema', 'arena', 'stadium', 'harbor', 'dock', 'pier', 'lighthouse',
  'station', 'depot', 'terminal', 'airport', 'runway', 'highway', 'avenue', 'boulevard', 'alley', 'lane',
  'street', 'plaza', 'square', 'courtyard', 'atrium', 'balcony', 'terrace', 'rooftop', 'basement', 'hallway',

  // objects & tools
  'book', 'page', 'letter', 'paper', 'pen', 'pencil', 'brush', 'canvas', 'palette', 'lens',
  'camera', 'photo', 'album', 'record', 'tape', 'radio', 'speaker', 'headphone', 'microphone', 'guitar',
  'piano', 'violin', 'drum', 'flute', 'trumpet', 'harp', 'bell', 'chime', 'whistle', 'horn',
  'clock', 'watch', 'compass', 'map', 'globe', 'atlas', 'anchor', 'sail', 'oar', 'paddle',
  'rope', 'knot', 'net', 'hook', 'ladder', 'bucket', 'basket', 'bottle', 'jar', 'kettle',
  'spoon', 'fork', 'knife', 'plate', 'bowl', 'cup', 'mug', 'pot', 'pan', 'oven',
  'lamp', 'lantern', 'candle', 'torch', 'mirror', 'window', 'door', 'key', 'lock', 'chest',
  'box', 'crate', 'barrel', 'bag', 'sack', 'pocket', 'button', 'zipper', 'needle', 'thread',
  'cloth', 'wool', 'silk', 'linen', 'leather', 'armor', 'helmet', 'shield', 'sword', 'dagger',
  'arrow', 'bow', 'quiver', 'spear', 'axe', 'hammer', 'anvil', 'chisel', 'wrench', 'drill',
  'gear', 'cog', 'wheel', 'axle', 'spring', 'lever', 'pulley', 'piston', 'engine', 'motor',

  // abstract & mood
  'quiet', 'calm', 'still', 'serene', 'gentle', 'soft', 'warm', 'cool', 'bright', 'dark',
  'deep', 'high', 'low', 'wide', 'narrow', 'sharp', 'smooth', 'rough', 'heavy', 'light',
  'swift', 'slow', 'brave', 'bold', 'shy', 'clever', 'wise', 'kind', 'wild', 'tame',
  'strange', 'odd', 'weird', 'bizarre', 'curious', 'hidden', 'secret', 'lost', 'found', 'new',
  'old', 'ancient', 'modern', 'future', 'past', 'echo', 'whisper', 'shadow', 'glimmer', 'glow',
  'dream', 'sleep', 'memory', 'thought', 'idea', 'notion', 'story', 'legend', 'myth', 'fable',
  'song', 'melody', 'rhythm', 'harmony', 'tempo', 'verse', 'poem', 'prose', 'riddle', 'joke',
  'puzzle', 'game', 'quest', 'journey', 'voyage', 'adventure', 'treasure', 'fortune', 'luck', 'chance',
  'mystery', 'wonder', 'magic', 'spell', 'charm', 'curse', 'omen', 'sign', 'signal', 'pattern',
  'color', 'hue', 'shade', 'tint', 'gloss', 'shine', 'spark', 'flash', 'blaze', 'flicker',

  // work & making
  'maker', 'builder', 'craft', 'design', 'sketch', 'draft', 'plan', 'scheme', 'blueprint', 'model',
  'prototype', 'sample', 'test', 'trial', 'proof', 'logic', 'reason', 'method', 'system', 'process',
  'cycle', 'loop', 'circuit', 'signal', 'network', 'grid', 'mesh', 'weave', 'fabric', 'texture',
  'grain', 'fiber', 'strand', 'cable', 'wire', 'circuit', 'chip', 'board', 'screen', 'pixel',
  'vector', 'matrix', 'data', 'code', 'byte', 'token', 'server', 'cloud', 'cache', 'stack',
  'queue', 'patch', 'build', 'branch', 'merge', 'commit', 'deploy', 'launch', 'orbit', 'probe',

  // food
  'bread', 'toast', 'crumb', 'butter', 'cheese', 'honey', 'sugar', 'salt', 'pepper', 'spice',
  'herb', 'bean', 'pea', 'corn', 'wheat', 'barley', 'oat', 'rice', 'berry', 'apple',
  'pear', 'plum', 'peach', 'cherry', 'grape', 'melon', 'lemon', 'lime', 'orange', 'mango',
  'fig', 'date', 'nut', 'almond', 'walnut', 'pecan', 'cocoa', 'coffee', 'tea', 'cider',

  // people & roles
  'friend', 'neighbor', 'stranger', 'wanderer', 'drifter', 'traveler', 'pilgrim', 'nomad', 'explorer', 'pioneer',
  'captain', 'sailor', 'pilot', 'ranger', 'keeper', 'warden', 'hermit', 'monk', 'bard', 'knight',
  'smith', 'weaver', 'potter', 'baker', 'brewer', 'farmer', 'hunter', 'fisher', 'miner', 'healer',
];
