export async function waitForPerformanceCompletion(
  robotPromise,
  audioPromise,
  onRobotDone = () => {},
  onAudioDone = () => {},
) {
  const trackedRobot = Promise.resolve(robotPromise).then((result) => {
    onRobotDone(result);
    return result;
  });
  const trackedAudio = Promise.resolve(audioPromise).then((result) => {
    onAudioDone(result);
    return result;
  });
  const [robot, audio] = await Promise.all([trackedRobot, trackedAudio]);
  return { robot, audio };
}
