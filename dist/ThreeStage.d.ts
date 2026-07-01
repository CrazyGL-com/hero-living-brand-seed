import * as React from 'react';
type LayoutMode = 'centered' | 'content-left' | 'content-right';
interface StageProps {
    rootRef: React.RefObject<HTMLElement | null>;
    size: {
        width: number;
        height: number;
        dpr: number;
    };
    input: {
        x: number;
        y: number;
        active: boolean;
    };
    reducedMotion: boolean;
    layout: LayoutMode;
    logo: string;
    useGlbMaterials: boolean;
    logoColor: string;
    logoSize: number;
    growDuration: number;
    replayInterval: number;
    pollenCount: number;
    pollenColor: string;
    pollenSpeed: number;
    pollenSize: number;
    windStrength: number;
    pointerParallax: number;
    transparentBackground: boolean;
}
export default function ThreeStage(props: StageProps): import("react/jsx-runtime").JSX.Element;
export {};
