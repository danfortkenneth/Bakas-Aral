import React, { useRef, useState, useEffect } from 'react';
import { 
  StyleSheet, 
  View, 
  PanResponder, 
  TouchableOpacity, 
  Text, 
  Animated, 
  Dimensions, 
  ActivityIndicator,
  Alert
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { createAudioPlayer } from 'expo-audio';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useLanguage } from '../_layout';
import { LETTER_COLORS, PHONETIC_PHRASES, getCharacter } from '../../constants/characterLibrary';
import { PRAISE_SOUND, VOICE_LINES } from '../../constants/voiceLines';
import { normalizeFor, useResponsive } from '../../lib/responsive';
import { unlockSticker } from '../../lib/stickers';
import { hintLevelFor, loadAttempts, recordAttempt, type HintLevel } from '../../lib/adaptive';
import { COLORS, RADIUS } from '../../lib/theme';
import { haptics } from '../../lib/haptics';
import TraceCanvas from '../../components/TraceCanvas';
import SpeakingAvatar, { type AvatarLine } from '../../components/SpeakingAvatar';
import {
  ENDPOINT_TOLERANCE,
  MIN_MOVES,
  REQUIRED_COVERAGE,
  TRACE_TOLERANCE,
  allStrokesTraced,
  analyseStrokes,
  dotTolerance,
  fitTracingCanvas,
  markCoveredSegments,
  markStrokeCoverage,
  nearestStrokeId,
  requiredHits,
  samplePolyline,
} from '../../lib/tracing';

// Initial metrics for the static stylesheet. The live canvas below uses
// useResponsive() so split-screen / foldable resizes still map touches 1:1.
const INITIAL_WIDTH = Dimensions.get('window').width;
const INITIAL_HEIGHT = Dimensions.get('window').height;
const normalize = (size: number) => normalizeFor(INITIAL_WIDTH, size);
const isTablet = Math.min(INITIAL_WIDTH, INITIAL_HEIGHT) >= 600;

/** Header content height below the top safe-area inset. */
const HEADER_SPACE = 88;
const r = (value: number) => Math.round(value * 10) / 10;

export default function SandboxScreen() {
  const router = useRouter();
  const { lang } = useLanguage();
  const params = useLocalSearchParams();

  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight, isTablet: isTabletDevice } = useResponsive();

  // The canvas fills the space under the header, kept at the character's 2:3
  // ratio so touch coordinates map 1:1 to the 400×600 viewBox on every device.
  const canvas = fitTracingCanvas(
    windowWidth * 0.92,
    Math.max(160, windowHeight - insets.top - HEADER_SPACE - insets.bottom)
  );
  const canvasRef = useRef(canvas);
  useEffect(() => {
    canvasRef.current = { width: canvas.width, height: canvas.height };
  }, [canvas.width, canvas.height]);

  const selectedChar = (params.selectedChar as string) || 'A';
  const selectedCharRef = useRef(selectedChar);
  useEffect(() => {
    selectedCharRef.current = selectedChar;
  }, [selectedChar]);
  const studentName = (params.studentName as string) || (params.nickname as string) || 'mae';
  const activeAvatar = ((params.activeAvatar as string) || (params.avatar as string) || 'tiger').toLowerCase();
  const practiceChars = ((params.practiceChars as string) || '').split('').filter(Boolean);
  const practiceIndex = Math.max(0, Number(params.practiceIndex) || 0);
  const starsSoFar = Math.max(0, Number(params.earnedStars) || 0);
  const nextPracticeChar = practiceChars[practiceIndex + 1];

  const charData = getCharacter(selectedChar);

  const [paths, setPaths] = useState<string[]>([]);
  const [isOnPath, setIsOnPath] = useState<boolean>(true);
  const [isFinished, setIsFinished] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);

  
  const [earnedStars, setEarnedStars] = useState<number>(3);
  
  const hitPoints = useRef<number[]>([]);
  const totalPointsCount = charData.points.length;
  const hitsNeeded = requiredHits(totalPointsCount);
  const [hitIds, setHitIds] = useState<number[]>([]);
  /** Covered portions of the guide line, drawn as the purple traced fill. */
  const [fillPaths, setFillPaths] = useState<string[]>([]);
  /** Bee position in viewBox coordinates. */
  const [beePos, setBeePos] = useState<{ x: number; y: number }>(() => {
    const first = charData.points[0];
    return first ? { x: first.x, y: first.y } : { x: 200, y: 300 };
  });
  /** What the side avatar says and when to say it again. */
  const [avatarLine, setAvatarLine] = useState<AvatarLine>(() => ({
    ph: `Sundan ang mga puting tuldok para mabuo ang ${selectedChar}. Simulan sa bee!`,
    en: `Follow the white dots to make ${selectedChar}. Start at the bee!`,
  }));
  const [avatarTrigger, setAvatarTrigger] = useState(0);
  /** Increments when the finish voice ends, so the image reveal waits for it. */
  const [revealSignal, setRevealSignal] = useState(0);
  const [demoToken, setDemoToken] = useState(0);
  const [hintLevel, setHintLevel] = useState<HintLevel>(0);
  useEffect(() => {
    let active = true;
    loadAttempts(selectedChar).then((attempts) => {
      if (active) setHintLevel(hintLevelFor(attempts));
    });
    return () => { active = false; };
  }, [selectedChar]);

  /** Lines are rebuilt from the current character so the avatar stays in sync. */
  const instructionLine = (): AvatarLine => ({
    ph: `Sundan ang mga puting tuldok para mabuo ang ${selectedChar}. Simulan sa bee!`,
    en: `Follow the white dots to make ${selectedChar}. Start at the bee!`,
  });

  const [fadeAnim] = useState(() => new Animated.Value(0));
  const [cardScale] = useState(() => new Animated.Value(0.86));
  const [starAnims] = useState(() => [0, 1, 2].map(() => new Animated.Value(0)));
  const [rewardReady, setRewardReady] = useState(false);
  const rewardTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const totalMoves = useRef<number>(0);
  const errorMoves = useRef<number>(0);
  const finishedRef = useRef<boolean>(false);
  const coveredSegments = useRef<Set<number>>(new Set());
  /** Only segments of the stroke under the finger — drives the violet fill. */
  const fillSegments = useRef<Set<number>>(new Set());
  /** Keeps the fill locked to one stroke while the finger is down. */
  const fillStrokeLock = useRef<number | null>(null);
  /** Raw points of every stroke drawn in this attempt — powers undo. */
  const strokePoints = useRef<{ x: number; y: number }[][]>([]);

  /**
   * Builds SVG sub-paths out of the covered guide segments so the purple fill
   * always follows the letter exactly, even when a child's finger wanders a
   * little inside the generous tracing tolerance.
   */
  const computeFillPaths = () => {
    const covered = fillSegments.current;
    const segments = charData.segments;
    const result: string[] = [];
    let current = '';
    let previousEnd: { x: number; y: number } | null = null;

    for (let i = 0; i < segments.length; i++) {
      const segment = segments[i];
      if (!covered.has(i)) {
        if (current) result.push(current);
        current = '';
        previousEnd = null;
        continue;
      }

      const breaksStroke =
        !current ||
        !previousEnd ||
        Math.hypot(segment.x1 - previousEnd.x, segment.y1 - previousEnd.y) > 1;

      if (breaksStroke) {
        if (current) result.push(current);
        current = `M${r(segment.x1)},${r(segment.y1)}`;
      }
      current += ` L${r(segment.x2)},${r(segment.y2)}`;
      previousEnd = { x: segment.x2, y: segment.y2 };
    }
    if (current) result.push(current);
    setFillPaths(result);
  };

  /**
   * Fills the gap between two touch samples. Fast strokes generate sparse
   * native events, so without interpolation the violet trail lags behind the
   * finger. Samples are painted immediately and independently of the dots.
   */
  const paintBetween = (from: { x: number; y: number }, to: { x: number; y: number }) => {
    for (const sample of samplePolyline([from, to], 8)) {
      const locked = fillStrokeLock.current;
      // Lock onto the stroke of the next unhit dot — short connector strokes
      // (the flag of "1", the foot of "2") sit right beside longer ones, so a
      // plain nearest-segment lookup would skip them.
      const nextStrokeId = charData.points.find((point: any) => !hitPoints.current.includes(point.id))?.strokeId;
      const strokeId = locked ?? nextStrokeId ?? nearestStrokeId(sample.x, sample.y, charData.segments);
      const before = fillSegments.current.size;
      markCoveredSegments(sample.x, sample.y, charData.segments, TRACE_TOLERANCE, coveredSegments.current);
      markStrokeCoverage(sample.x, sample.y, charData.segments, 90, fillSegments.current, strokeId);
      if (fillStrokeLock.current === null && fillSegments.current.size > before && strokeId !== undefined) {
        fillStrokeLock.current = strokeId;
      }
    }
    computeFillPaths();
  };

  // Haptics: the tactile "texture" of the stroke is a core part of the game.
  const lastWarnTime = useRef<number>(0);

  const errorPlayerRef = useRef<any>(null);
  /** Recorded A voice lines: letter at start, praise at the halfway point. */
  /** Recorded voice lines per character + shared praise. */
  const letterAudioRef = useRef<Record<string, any>>({});
  const finishAudioRef = useRef<Record<string, any>>({});
  const introAudioRef = useRef<any>(null);
  const [introPlaying, setIntroPlaying] = useState(false);
  const initialMountRef = useRef(true);
  const praiseAudioRef = useRef<any>(null);
  const revealTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const praisePlayedRef = useRef(false);
  const onPathRef = useRef(true);
  const lastErrorSoundTime = useRef<number>(0);

  /** Continuous texture is handled centrally, including curve-aware spacing. */
  const pulseHaptic = (x: number, y: number) => haptics.textureTick(x, y);

  /** Warn at most a few times per second so the phone does not buzz nonstop. */
  const warnHaptic = () => {
    const now = Date.now();
    if (now - lastWarnTime.current < 350) return;
    lastWarnTime.current = now;
    haptics.offPath();
  };

  /** Recomputes dots/coverage/accuracy from the strokes still on screen. */
  const rebuildProgress = () => {
    const analysis = analyseStrokes(
      strokePoints.current,
      charData.points,
      charData.segments,
      TRACE_TOLERANCE,
      ENDPOINT_TOLERANCE
    );
    hitPoints.current = analysis.hits;
    coveredSegments.current = analysis.covered;
  fillSegments.current = analysis.fillCovered;
    totalMoves.current = analysis.moves;
    errorMoves.current = analysis.offPath;
    setHitIds(analysis.hits);
    computeFillPaths();
    const next = charData.points.find((point: any) => !analysis.hits.includes(point.id));
    setBeePos(next ? { x: next.x, y: next.y } : { x: 200, y: 300 });
  };

  const handleReset = () => {
    setPaths([]);
    setIsOnPath(true);
    onPathRef.current = true;
    setIsFinished(false);
    hitPoints.current = [];
    setHitIds([]);
    totalMoves.current = 0;
    errorMoves.current = 0;
    finishedRef.current = false;
    praisePlayedRef.current = false;
    setRevealSignal(0);
    if (revealTimerRef.current) clearTimeout(revealTimerRef.current);
    coveredSegments.current.clear();
  fillSegments.current.clear();
  fillStrokeLock.current = null;
    strokePoints.current = [];
    setFillPaths([]);
    const first = charData.points[0];
    setBeePos(first ? { x: first.x, y: first.y } : { x: 200, y: 300 });
    lastWarnTime.current = 0;
    fadeAnim.setValue(0);
    cardScale.setValue(0.86);
    starAnims.forEach((anim) => anim.setValue(0));
    if (rewardTimer.current) clearTimeout(rewardTimer.current);
    rewardTimer.current = null;
    setRewardReady(false);
    setAvatarLine(instructionLine());
    setAvatarTrigger((value) => value + 1);
  };

  /** Removes the last stroke and rebuilds the progress from what remains. */
  const handleUndo = () => {
    if (finishedRef.current || strokePoints.current.length === 0) return;
    strokePoints.current.pop();
    setPaths((prev) => prev.slice(0, -1));
    rebuildProgress();
    fillStrokeLock.current = null;
    haptics.undo();
  };

  const handleExitOrContinue = () => {
    // Exiting mid-trace goes back to the parent dashboard.
    if (!isFinished || !nextPracticeChar) {
      router.replace('/parent-dashboard' as any);
      return;
    }

    // Guided set: advance to the next character, carrying the earned stars.
    router.replace({
      pathname: '/parent-dashboard/sandbox' as any,
      params: {
        studentName,
        activeAvatar,
        selectedChar: nextPracticeChar,
        practiceChars: practiceChars.join(''),
        practiceIndex: String(practiceIndex + 1),
        earnedStars: String(starsSoFar + earnedStars),
      },
    });
  };

  useEffect(() => {
    // Resetting tracing state on character change is intentional.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    handleReset();
    setDemoToken(0);
    if (initialMountRef.current) {
      initialMountRef.current = false;
      return;
    }
    if (selectedChar === 'A' && introAudioRef.current) {
      setIntroPlaying(true);
      try { introAudioRef.current.seekTo(0); introAudioRef.current.play(); } catch { setIntroPlaying(false); }
    } else {
      setIntroPlaying(false);
    }
    // handleReset only touches stable setters/refs, so it is intentionally omitted.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedChar]);

  useEffect(() => {
    const letters = letterAudioRef.current;
    const finishes = finishAudioRef.current;
    const failed: string[] = [];
    try {
      try { errorPlayerRef.current = createAudioPlayer(require('../../assets/sounds/error.mp3')); } catch (e) { console.log('error.mp3 failed:', e); failed.push('error'); }
      try { praiseAudioRef.current = createAudioPlayer(PRAISE_SOUND); } catch (e) { console.log('praise failed:', e); failed.push('praise'); }
      try {
        if (VOICE_LINES.A?.intro) {
          const p = createAudioPlayer(VOICE_LINES.A.intro);
          introAudioRef.current = p;
          p.addListener('playbackStatusUpdate', (status: any) => {
            if (status.didJustFinish) setIntroPlaying(false);
            if (status.isPlaying) setIntroPlaying(true);
          });
          if (selectedChar === 'A') {
            // eslint-disable-next-line react-hooks/set-state-in-effect
            setIntroPlaying(true);
            try { p.seekTo(0); p.play(); } catch { setIntroPlaying(false); }
          }
        }
      } catch (e) { console.log('intro failed:', e); failed.push('intro'); }
      for (const [character, line] of Object.entries(VOICE_LINES)) {
        try {
          if (line.start) letters[character] = createAudioPlayer(line.start);
        } catch (e) {
          console.log(`start audio failed for ${character}:`, e);
          failed.push(`${character} start`);
        }
        try {
          if (line.finish) {
            const player = createAudioPlayer(line.finish);
            finishes[character] = player;
            player.addListener('playbackStatusUpdate', (status: any) => {
              if (status.didJustFinish) {
                if (revealTimerRef.current) clearTimeout(revealTimerRef.current);
                setRevealSignal((value) => value + 1);
              }
            });
          }
        } catch (e) {
          console.log(`finish audio failed for ${character}:`, e);
          failed.push(`${character} finish`);
        }
      }
    } catch (e) {
      console.log("Error initializing static audio players:", e);
    }
    if (failed.length > 0) {
      setTimeout(() => {
        Alert.alert(
          'Audio init issues',
          `Failed to load: ${failed.join(', ')}. Check these files.`
        );
      }, 500);
    }

    return () => {
      try {
        if (errorPlayerRef.current) errorPlayerRef.current.remove();
        if (praiseAudioRef.current) praiseAudioRef.current.remove();
        if (introAudioRef.current) introAudioRef.current.remove();
        Object.values(letters).forEach((player) => player.remove());
        Object.values(finishes).forEach((player) => player.remove());
        if (revealTimerRef.current) clearTimeout(revealTimerRef.current);
      } catch {}
    };
  }, []);

  // Clear any pending reward timer if the screen closes mid-reveal.
  useEffect(() => {
    return () => {
      if (rewardTimer.current) clearTimeout(rewardTimer.current);
    };
  }, []);

  const saveLocalHomePractice = async (finalAccuracy: number) => {
    setSaving(true);
    try {
      const practiceRecord = {
        letter: selectedChar,
        nickname: studentName,
        avatar: activeAvatar,
        accuracy: `${finalAccuracy}%`,
        duration: "30s",
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        school: "Home Sandbox Practice",
        offPathCount: errorMoves.current,
        strokeCount: strokePoints.current.length,
      };

      const existingHistory = await AsyncStorage.getItem('@parent_sync_history');
      let historyArray = existingHistory ? JSON.parse(existingHistory) : [];
      historyArray.unshift(practiceRecord);

      await AsyncStorage.setItem('@parent_sync_history', JSON.stringify(historyArray));
    } catch {
      console.log("Saved practice locally.");
    } finally {
      setSaving(false);
    }
  };

  /**
   * Forgiving completion: most guide dots reached, most of the line traced,
   * and real movement (not a single tap). Runs on every touch and on release.
   */
  const tryFinish = () => {
    if (finishedRef.current) return;

    // Replay the strokes from scratch: isolated dot taps are ignored here, so
    // they cannot satisfy the dots/coverage rules.
    const analysis = analyseStrokes(
      strokePoints.current,
      charData.points,
      charData.segments,
      TRACE_TOLERANCE,
      ENDPOINT_TOLERANCE
    );
    hitPoints.current = analysis.hits;
    coveredSegments.current = analysis.covered;
    setHitIds(analysis.hits);

    const dotsHit = analysis.hits.length;
    const totalSegments = charData.segments.length;
    const coverage = totalSegments > 0 ? analysis.covered.size / totalSegments : 0;
    if (
      dotsHit < hitsNeeded ||
      coverage < REQUIRED_COVERAGE ||
      analysis.moves < MIN_MOVES ||
      !allStrokesTraced(charData.segments, analysis.fillCovered)
    ) {
      return;
    }

    finishedRef.current = true;

    const calculatedScore = Math.max(50, Math.round(((analysis.moves - analysis.offPath) / analysis.moves) * 100));

    let stars = 1;
    if (calculatedScore >= 90) stars = 3;
    else if (calculatedScore >= 75) stars = 2;

    setEarnedStars(stars);
    setIsFinished(true);
    setIsOnPath(true);

    const finishPlayer = finishAudioRef.current[selectedCharRef.current];
    if (finishPlayer) {
      // Recorded finish line — the image reveal waits for it to end.
      try {
        finishPlayer.seekTo(0);
        finishPlayer.play();
        revealTimerRef.current = setTimeout(() => setRevealSignal((value) => value + 1), 10000);
      } catch {
        setRevealSignal((value) => value + 1);
      }
    } else {
      setAvatarLine({
      ph: `${selectedCharRef.current} para sa ${charData.word}! Ang galing mo!`,
      en: `${selectedCharRef.current} for ${charData.word}! Great job!`,
    });
      setAvatarTrigger((value) => value + 1);
      revealTimerRef.current = setTimeout(() => setRevealSignal((value) => value + 1), 1200);
    }

    haptics.replayStrokes(strokePoints.current);
    haptics.finished();
    unlockSticker(selectedChar);
    recordAttempt(selectedChar);
    saveLocalHomePractice(calculatedScore);

    // Reward reveal: a short pause lets the finished letter register first,
    // then the card eases in and the stars pop one by one.
    fadeAnim.setValue(0);
    cardScale.setValue(0.86);
    starAnims.forEach((anim) => anim.setValue(0));

    // Keep the card non-interactive until it is actually visible.
    setRewardReady(false);
    if (rewardTimer.current) clearTimeout(rewardTimer.current);
    rewardTimer.current = setTimeout(() => setRewardReady(true), 400);

    Animated.parallel([
      Animated.sequence([
        Animated.delay(400),
        Animated.timing(fadeAnim, {
          toValue: 1,
          duration: 320,
          useNativeDriver: true,
        }),
      ]),
      Animated.sequence([
        Animated.delay(400),
        Animated.spring(cardScale, {
          toValue: 1,
          friction: 6,
          tension: 70,
          useNativeDriver: true,
        }),
      ]),
      ...starAnims.map((anim, index) =>
        Animated.sequence([
          Animated.delay(760 + index * 140),
          Animated.spring(anim, {
            toValue: 1,
            friction: 5,
            tension: 110,
            useNativeDriver: true,
          }),
        ])
      ),
    ]).start();
  };

  const registerTouch = (x: number, y: number) => {
    if (finishedRef.current) return;
    totalMoves.current += 1;

    // 1. Mark every guide dot the finger reached. Endpoint dots are more
    // forgiving, so a child who starts slightly off still gets credit.
    let gainedDot = false;
    charData.points.forEach((point: any) => {
      if (hitPoints.current.includes(point.id)) return;
      if (Math.hypot(x - point.x, y - point.y) <= dotTolerance(point)) {
        hitPoints.current.push(point.id);
        gainedDot = true;
      }
    });
    if (gainedDot) {
      setHitIds([...hitPoints.current]);
      haptics.checkpoint();

      // Recorded praise halfway through a recorded character.
      if (
        VOICE_LINES[selectedChar]?.start &&
        !praisePlayedRef.current &&
        hitPoints.current.length >= Math.ceil(hitsNeeded / 2) &&
        praiseAudioRef.current
      ) {
        praisePlayedRef.current = true;
        try { praiseAudioRef.current.seekTo(0); praiseAudioRef.current.play(); } catch {}
      }
    }

    // 2. Track coverage + check the finger is still inside the writing lane.
    const distance = markCoveredSegments(
      x,
      y,
      charData.segments,
      TRACE_TOLERANCE,
      coveredSegments.current
    );
    setBeePos({ x, y });

    if (distance <= TRACE_TOLERANCE) {
      if (!onPathRef.current) haptics.backOnPath();
      onPathRef.current = true;
      setIsOnPath(true);
      // Continuous light ticks let the child feel the stroke under their finger.
      pulseHaptic(x, y);
    } else {
      onPathRef.current = false;
      setIsOnPath(false);
      errorMoves.current += 1;
      warnHaptic();

      const now = Date.now();
      if (now - lastErrorSoundTime.current > 1200 && errorPlayerRef.current) {
        lastErrorSoundTime.current = now;
        try {
          errorPlayerRef.current.seekTo(0);
          errorPlayerRef.current.play();
        } catch {}
      }
    }

    // 3. Reward as soon as the shape is done — no need to lift the finger first.
    tryFinish();
  };

  /** The avatar says the character's sound twice when a new trace starts. */
  const announcePhonetic = () => {
    const phrase = PHONETIC_PHRASES[selectedChar] ?? {
      ph: `${selectedChar}, ${selectedChar}!`,
      en: `${selectedChar}, ${selectedChar}!`,
    };
    setAvatarLine(phrase);
    setAvatarTrigger((value) => value + 1);
    setDemoToken((value) => value + 1);
  };

  // PanResponder is created once, so it must call the latest handlers.
  const handlersRef = useRef({ registerTouch, tryFinish, announcePhonetic, paintBetween });
  useEffect(() => {
    handlersRef.current = { registerTouch, tryFinish, announcePhonetic, paintBetween };
  });

  // PanResponder callbacks run in gesture handlers, not during render; refs are safe here.
  // eslint-disable-next-line react-hooks/refs
  const [panResponder] = useState(() =>
    PanResponder.create({
      onStartShouldSetPanResponder: () => !finishedRef.current,
      onMoveShouldSetPanResponder: () => !finishedRef.current,
      
      onPanResponderGrant: (evt) => {
        if (finishedRef.current) return;
        const { locationX, locationY } = evt.nativeEvent;
        const svgX = (locationX / canvasRef.current.width) * 400;
        const svgY = (locationY / canvasRef.current.height) * 600;
        if (strokePoints.current.length === 0) {
          const startPlayer = letterAudioRef.current[selectedCharRef.current];
          if (startPlayer) {
            try { startPlayer.seekTo(0); startPlayer.play(); } catch {}
          } else {
            handlersRef.current.announcePhonetic();
          }
        }
        setDemoToken(1);
        strokePoints.current.push([{ x: svgX, y: svgY }]);
        fillStrokeLock.current = null;
        handlersRef.current.paintBetween({ x: svgX, y: svgY }, { x: svgX, y: svgY });
        haptics.startStroke();
        setPaths((prev) => [...prev, `M${svgX.toFixed(1)},${svgY.toFixed(1)}`]);
        handlersRef.current.registerTouch(svgX, svgY);
      },

      onPanResponderMove: (evt) => {
        if (finishedRef.current) return;
        const { locationX, locationY } = evt.nativeEvent;
        const svgX = (locationX / canvasRef.current.width) * 400;
        const svgY = (locationY / canvasRef.current.height) * 600;

        const currentStroke = strokePoints.current[strokePoints.current.length - 1];
        const previous = currentStroke ? currentStroke[currentStroke.length - 1] : null;
        if (currentStroke) currentStroke.push({ x: svgX, y: svgY });
        if (previous) handlersRef.current.paintBetween(previous, { x: svgX, y: svgY });

        setPaths((prev) => {
          if (prev.length === 0) return prev;
          const updated = [...prev];
          updated[updated.length - 1] = `${updated[updated.length - 1]} L${svgX.toFixed(1)},${svgY.toFixed(1)}`;
          return updated;
        });
        handlersRef.current.registerTouch(svgX, svgY);
      },

      onPanResponderRelease: () => {
        const lastStroke = strokePoints.current[strokePoints.current.length - 1];
        if (!finishedRef.current && lastStroke && haptics.isRealStroke(lastStroke)) haptics.strokeDone();
        handlersRef.current.tryFinish();
      },

      // Android can steal the gesture (notification, parent scroll). Without this
      // a finished shape would never unlock the reward.
      onPanResponderTerminate: () => {
        const lastStroke = strokePoints.current[strokePoints.current.length - 1];
        if (!finishedRef.current && lastStroke && haptics.isRealStroke(lastStroke)) haptics.strokeDone();
        handlersRef.current.tryFinish();
      },
    })
  );

  return (
    <View style={[styles.container, !isOnPath && styles.errorBg]}>
        
        <SafeAreaView edges={['top']} style={styles.overlay}>
          <View style={styles.topRow}>
            <TouchableOpacity style={styles.backBtn} onPress={handleExitOrContinue}>
              <Ionicons name="arrow-back" size={24} color="#333" />
            </TouchableOpacity>

            <View style={[styles.statusBadge, { backgroundColor: isFinished ? COLORS.mintSoft : (isOnPath ? '#FEF3C7' : '#FEE2E2') }]}>
              <Text
                style={styles.statusText}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.8}
              >
                {isFinished 
                  ? (lang === 'ph' ? `ANG GALING, ${studentName.toUpperCase()}!` : `GREAT JOB, ${studentName.toUpperCase()}!`) 
                  : !isOnPath
                    ? (lang === 'ph' ? 'LUMAMPAS!' : 'OOPS!')
                    : hitIds.length >= hitsNeeded
                      ? (lang === 'ph' ? 'TAPUSIN NA!' : 'FINISH IT!')
                      : (lang === 'ph' ? 'BAKASIN MO' : 'TRACE ME')}
              </Text>
            </View>

            <View style={styles.topActions}>
              <TouchableOpacity
                style={styles.backBtn}
                onPress={() => setDemoToken(0)}
                accessibilityLabel={lang === 'ph' ? 'Ipakita ulit ang guhit' : 'Show me again'}
              >
                <Ionicons name="play" size={20} color="#333" />
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.backBtn, (paths.length === 0 || isFinished) && styles.backBtnDisabled]}
                onPress={handleUndo}
                disabled={paths.length === 0 || isFinished}
                accessibilityLabel={lang === 'ph' ? 'I-undo ang huling guhit' : 'Undo last stroke'}
              >
                <Ionicons name="arrow-undo" size={22} color="#333" />
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.backBtn}
                onPress={handleReset}
                accessibilityLabel={lang === 'ph' ? 'Ulitin mula sa simula' : 'Start over'}
              >
                <Ionicons name="refresh" size={22} color="#333" />
              </TouchableOpacity>
            </View>
          </View>

          {/* Live progress so the child can see how much is left */}
          <View style={styles.progressRow}>
            <View style={styles.progressTrack}>
              <View
                style={[
                  styles.progressFill,
                  { width: `${Math.min(100, Math.round((hitIds.length / hitsNeeded) * 100))}%` },
                ]}
              />
            </View>
            <Text style={styles.progressLabel}>
              {`${Math.min(hitIds.length, totalPointsCount)}/${totalPointsCount}`}
            </Text>
          </View>
        </SafeAreaView>

        <View style={styles.canvasArea}>
          <TraceCanvas
            key={selectedChar}
            width={canvas.width}
            height={canvas.height}
            path={charData.path}
            points={charData.points}
            fillPaths={fillPaths}
            hitIds={hitIds}
            isFinished={isFinished}
            isOnPath={isOnPath}
            beePos={beePos}
            color={LETTER_COLORS[selectedChar] ?? '#0E5C5C'}
            segments={charData.segments}
            hintLevel={hintLevel}
            demoToken={demoToken}
            revealSignal={revealSignal}
            anchorImage={VOICE_LINES[selectedChar]?.image}
            panHandlers={panResponder.panHandlers}
          />
          <SpeakingAvatar
            line={avatarLine}
            lang={lang}
            trigger={avatarTrigger}
            speaking={introPlaying}
            size={isTabletDevice ? 96 : 56}
            style={styles.avatarSide}
          />
        </View>

        {isFinished && (
          <View style={styles.rewardOverlay} pointerEvents="box-none">
            <View style={styles.starRewardWrap}>
              <Animated.View
                pointerEvents="none"
                style={[styles.starReward, { opacity: fadeAnim, transform: [{ scale: cardScale }] }]}
              >
                <View style={{ alignItems: 'center', marginBottom: 6 }}>
                  <Text style={styles.summaryLetter}>{selectedChar}</Text>
                  <Text style={styles.summaryText}>
                    {lang === 'ph' ? 'Nakumpleto mo!' : 'You completed it!'}
                  </Text>
                </View>
                <View style={{ flexDirection: 'row', gap: 10, justifyContent: 'center' }}>
                {starAnims.map((anim, index) => (
                  <Animated.View key={index} style={{ transform: [{ scale: anim }] }}>
                    <Ionicons
                      name={earnedStars > index ? 'star' : 'star-outline'}
                      size={index === 1 ? 46 : 36}
                      color={earnedStars > index ? COLORS.sunny : '#E5E7EB'}
                      style={index === 1 ? { marginTop: -10 } : undefined}
                    />
                  </Animated.View>
                ))}
                </View>
              </Animated.View>
            </View>

            <Animated.View
              pointerEvents={rewardReady ? 'box-none' : 'none'}
              style={[styles.compactActions, { opacity: fadeAnim }]}
            >
              <TouchableOpacity
                style={[styles.compactBtn, styles.compactBtnSecondary]}
                onPress={handleReset}
              >
                <Ionicons name="refresh" size={18} color="#555" style={{ marginRight: 4 }} />
                <Text style={styles.compactBtnTextSecondary}>
                  {lang === 'ph' ? 'Ulitin' : 'Retry'}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.compactBtn} onPress={handleExitOrContinue} disabled={saving}>
                {saving ? (
                  <ActivityIndicator color="white" />
                ) : (
                  <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                    <Text style={styles.compactBtnText}>
                      {lang === 'ph' ? 'Ipagpatuloy' : 'Continue'}
                    </Text>
                    <Ionicons name="arrow-forward" size={18} color="white" style={{ marginLeft: 4 }} />
                  </View>
                )}
              </TouchableOpacity>
            </Animated.View>
          </View>
        )}

      </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.cream },
  errorBg: { backgroundColor: '#FFF0F0' },
  overlay: { paddingHorizontal: '6%', paddingTop: 10, paddingBottom: 6, zIndex: 10 },
  topRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', width: '100%' },
  topActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  backBtn: { width: 44, height: 44, borderRadius: 22, backgroundColor: 'white', justifyContent: 'center', alignItems: 'center', elevation: 3 },
  backBtnDisabled: { opacity: 0.35 },
  statusBadge: { paddingHorizontal: 22, paddingVertical: 10, borderRadius: 20, elevation: 2, flexShrink: 1, marginHorizontal: 8 },
  progressRow: { flexDirection: 'row', alignItems: 'center', marginTop: 10, width: '100%' },
  progressTrack: { flex: 1, height: 10, borderRadius: 5, backgroundColor: COLORS.sunnySoft, overflow: 'hidden' },
  progressFill: { height: '100%', borderRadius: 5, backgroundColor: COLORS.primary },
  progressLabel: { marginLeft: 10, fontSize: normalize(11), fontWeight: '900', color: '#92400E' },
  statusText: { fontWeight: '900', fontSize: normalize(12), color: '#333', letterSpacing: 0.5, textAlign: 'center' },
  canvasArea: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: '4%', paddingVertical: 6 },
  avatarSide: { left: -2, bottom: '12%' },
  starRewardWrap: { position: 'absolute', top: 130, left: 0, right: 0, alignItems: 'center' },
  starReward: { flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 4, backgroundColor: 'rgba(255,255,255,0.92)', borderRadius: RADIUS.md, borderWidth: 2, borderColor: COLORS.sunnySoft, paddingHorizontal: 22, paddingVertical: 12, elevation: 10, shadowColor: '#F59E0B', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.22, shadowRadius: 14 },
  summaryLetter: { fontSize: 40, fontWeight: '900', color: COLORS.ink, lineHeight: 42 },
  summaryText: { fontSize: 14, fontWeight: '700', color: '#6B7280', marginBottom: 4 },
  compactActions: { position: 'absolute', left: '5%', right: '5%', bottom: 8, flexDirection: 'row', gap: 10 },
  compactBtn: { flex: 1, backgroundColor: COLORS.primary, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', flexDirection: 'row' },
  compactBtnSecondary: { backgroundColor: '#F3F4F6' },
  compactBtnText: { color: 'white', fontWeight: '900', fontSize: normalize(12) },
  compactBtnTextSecondary: { color: '#555', fontWeight: '900', fontSize: normalize(12) },
  
  rewardOverlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, justifyContent: 'center', alignItems: 'center', zIndex: 30 },
  successContent: { backgroundColor: 'white', padding: 25, paddingTop: 22, borderRadius: 35, borderWidth: 3, borderColor: COLORS.sunnySoft, alignItems: 'center', elevation: 25, shadowColor: '#000', shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.18, shadowRadius: 20, width: isTablet ? 450 : '88%', maxHeight: '88%', flexShrink: 1 },
  rewardScroll: { width: '100%' },
  rewardScrollContent: { alignItems: 'center' },
  rewardTitle: { fontSize: normalize(16), fontWeight: '900', color: COLORS.primary, textAlign: 'center', letterSpacing: 0.3 },
  rewardSubtitle: { fontSize: normalize(11), color: '#666', textAlign: 'center', marginTop: 6, paddingHorizontal: 10, lineHeight: 15 },
  rewardBadgeRow: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#FEF3C7', paddingHorizontal: 14, paddingVertical: 6, borderRadius: 14, marginBottom: 10 },
  rewardBadgeText: { fontSize: normalize(10), fontWeight: '900', color: '#B45309', letterSpacing: 0.8 },
  rewardHeaderRow: { alignItems: 'center', width: '100%' },
  starsRewardRow: { flexDirection: 'row', gap: 6, marginVertical: 10, justifyContent: 'center', alignItems: 'center' },
  stickerEmblemFrameBox: { backgroundColor: '#F0FDF4', borderWidth: 3, borderColor: COLORS.mint, borderRadius: 25, padding: 15, marginVertical: 10, alignItems: 'center', width: '90%' },
  anchorImage: { width: isTablet ? 180 : 130, height: isTablet ? 180 : 130, marginBottom: 8 },
  anchorImageFallback: { width: isTablet ? 180 : 130, height: isTablet ? 180 : 130, marginBottom: 8, borderRadius: 24, backgroundColor: COLORS.mintSoft, alignItems: 'center', justifyContent: 'center' },
  anchorImageFallbackText: { fontSize: normalize(64), fontWeight: '900', color: '#16A34A' },
  stickerBadgePillLabel: { backgroundColor: COLORS.mint, color: '#141414', fontWeight: '900', fontSize: normalize(9), paddingHorizontal: 12, paddingVertical: 3, borderRadius: 10, textTransform: 'uppercase' },
  anchorTextDescription: { fontSize: normalize(11), fontWeight: '700', color: '#4B5563', marginBottom: 12, textAlign: 'center', paddingHorizontal: 5, lineHeight: 16 },
  accuracyPillTextBadge: { fontSize: normalize(11), color: '#16A34A', fontWeight: '900', backgroundColor: COLORS.mintSoft, paddingHorizontal: 12, paddingVertical: 4, borderRadius: 12, alignSelf: 'center', marginBottom: 18 },

  btnRow: { flexDirection: 'row', justifyContent: 'space-between', width: '100%', gap: 10 },
  modalBtn: { flex: 1, backgroundColor: COLORS.primary, paddingVertical: 14, borderRadius: 20, alignItems: 'center', justifyContent: 'center', elevation: 2, flexDirection: 'row' },
  modalBtnSecondary: { backgroundColor: '#F3F4F6' },
  modalBtnText: { color: 'white', fontWeight: '900', fontSize: normalize(12) },
  modalBtnTextSec: { color: '#555', fontWeight: '900', fontSize: normalize(12) }
});