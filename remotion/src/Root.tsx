import React from 'react';
import { Composition } from 'remotion';
import { WorkplaceIntro } from './WorkplaceIntro';
import { LoginSuccess } from './LoginSuccess';
import { INTRO_TIMELINE, LOGIN_SUCCESS_TIMELINE, MOTION_FPS } from './motionSpec';

export const RemotionRoot: React.FC = () => {
  return (
    <>
      <Composition
        id="WorkplaceIntro"
        component={WorkplaceIntro}
        durationInFrames={INTRO_TIMELINE.durationInFrames}
        fps={MOTION_FPS}
        width={1280}
        height={720}
      />
      <Composition
        id="LoginSuccess"
        component={LoginSuccess}
        durationInFrames={LOGIN_SUCCESS_TIMELINE.durationInFrames}
        fps={MOTION_FPS}
        width={1280}
        height={720}
        defaultProps={{ adminName: 'Kayla' }}
      />
    </>
  );
};
