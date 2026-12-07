/**
 * ============================================================================
 * ワールド・環境テーマ・夕暮れ〜ネオン街 ＆ 電線・障害物ジェネレーター（完全プール化版）
 * ============================================================================
 * スマホ60fps安定化のため：
 * - 街並みチャンク・建物・電柱・電線・カラス・変圧器・断線を起動時に一括生成してプール再利用
 * - 全オブジェクトで単一の Geometry / Material インスタンスを共有
 * - シーン内ライトは HemisphereLight + DirectionalLight の計2灯のみ
 * - プレイ中の new 生成・scene.add / scene.remove をゼロに抑制（GCスパイク防止）
 */

class WorldManager {
  constructor(scene, sparkSystem) {
    this.scene = scene;
    this.sparkSystem = sparkSystem;

    // アクティブ管理配列（中身はすべて事前確保プールの参照のみ）
    this.chunks = [];
    this.obstacles = [];

    this.chunkCounter = 0;
    this.distSinceLastSpawnZ = 0;
    this.nextSpawnTargetZ = 30.0;
    this.chunksSinceLastGap = 99;
    this.upperWireStreakRemaining = 0;
    this.upperWireActiveLanes = [0, 0];
    this.upperWireActiveCount = 0;
    this.currentHvIntensityBoost = 0;

    this._initThemeColorCache();
    this._initSharedGeometries();
    this._initSharedMaterials();
    this._initLightsAndSky();
    this._initObjectPools();
    this.applyThemeByDistance(0);
  }

  /**
   * 3フェーズすべての THREE.Color を起動時に1度だけ生成してキャッシュ
   */
  _initThemeColorCache() {
    this.phaseColors = {};
    for (const [key, p] of Object.entries(THEME_CONFIG.phases)) {
      this.phaseColors[key] = {
        skyTop: new THREE.Color(p.sky.topColor),
        skyMid: new THREE.Color(p.sky.midColor),
        skyHorizon: new THREE.Color(p.sky.horizonColor),
        sunGlow: new THREE.Color(p.sky.sunGlowColor),
        fog: new THREE.Color(p.fog.color),
        ambient: new THREE.Color(p.lights.ambientColor),
        dir: new THREE.Color(p.lights.dirColor),
        hemiSky: new THREE.Color(p.lights.hemiSkyColor),
        hemiGround: new THREE.Color(p.lights.hemiGroundColor),
        buildingBody: new THREE.Color(p.buildings.bodyColor),
        buildingRoof: new THREE.Color(p.buildings.roofColor),
        ground: new THREE.Color(p.street.groundColor),
        pole: new THREE.Color(p.street.poleColor),
        normalWire: new THREE.Color(p.wires.normalColor),
        normalWireEmissive: new THREE.Color(p.wires.normalEmissive),
        hvBase: new THREE.Color(p.wires.highVoltageBase),
        hvEmissive: new THREE.Color(p.wires.highVoltageEmissive),
      };
    }
  }

  /**
   * 全オブジェクトで使い回す共有 Geometry を起動時に1度だけ生成
   */
  _initSharedGeometries() {
    const unitWireCyl = new THREE.CylinderGeometry(1, 1, 1, 6);
    unitWireCyl.rotateX(Math.PI / 2);

    const unitCollarCyl = new THREE.CylinderGeometry(0.13, 0.13, 0.36, 8);
    unitCollarCyl.rotateX(Math.PI / 2);

    const unitRoofCone = new THREE.ConeGeometry(1, 1, 4);
    unitRoofCone.rotateY(Math.PI * 0.25);

    const crowBeakGeo = new THREE.ConeGeometry(0.1, 0.38, 4);
    crowBeakGeo.rotateX(Math.PI * 0.52);

    this.geos = {
      unitBox: new THREE.BoxGeometry(1, 1, 1),
      unitPlane: new THREE.PlaneGeometry(1, 1),
      unitSphere: new THREE.SphereGeometry(1, 8, 8),
      unitWireCyl,
      unitCollarCyl,
      unitRoofCone,
      poleCyl: new THREE.CylinderGeometry(0.16, 0.22, 1, 7),
      bucketCyl: new THREE.CylinderGeometry(0.28, 0.26, 0.75, 7),
      stubWireCyl: new THREE.CylinderGeometry(0.055, 0.045, 1.65, 6),
      // 変圧器・碍子共有ジオメトリ
      insulatorBandCyl: new THREE.CylinderGeometry(0.48, 0.48, 1, 9),
      insulatorRingCyls: [
        new THREE.CylinderGeometry(0.16, 0.19, 0.14, 8),
        new THREE.CylinderGeometry(0.14, 0.17, 0.14, 8),
        new THREE.CylinderGeometry(0.12, 0.15, 0.14, 8),
      ],
      // カラス共有ジオメトリ
      crowBodyCone: new THREE.ConeGeometry(0.38, 1.05, 7),
      crowHeadSphere: new THREE.SphereGeometry(0.27, 8, 7),
      crowBeakCone: crowBeakGeo,
      crowEyeSphere: new THREE.SphereGeometry(0.072, 6, 6),
      crowAuraSphere: new THREE.SphereGeometry(0.76, 8, 8),
      crowWingBox: new THREE.BoxGeometry(0.86, 0.06, 0.42),
    };
  }

  _createBuildingWindowTexture(isNeonBuilding = false) {
    if (typeof document === 'undefined' || !document.createElement) return null;
    const canvas = document.createElement('canvas');
    if (!canvas || !canvas.getContext) return null;

    canvas.width = 128;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, 128, 256);

    const cols = isNeonBuilding ? 5 : 4;
    const rows = isNeonBuilding ? 9 : 5;
    const padX = 8;
    const padY = 14;
    const cellW = (128 - padX * 2) / cols;
    const cellH = (256 - padY * 2) / rows;

    if (isNeonBuilding) {
      ctx.fillStyle = '#00f5ff';
      ctx.fillRect(0, 4, 128, 5);
      ctx.fillStyle = '#ff2a9d';
      ctx.fillRect(3, 12, 3, 232);
      ctx.fillRect(122, 12, 3, 232);
    }

    const warmColors = ['#ffb347', '#ffd280', '#fff1d0'];
    const neonColors = ['#00f5ff', '#ff2a9d', '#ffe033', '#9be8ff', '#ffb347'];

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const litProb = isNeonBuilding ? 0.62 : 0.46;
        if (Math.random() > litProb) continue;

        const palette = isNeonBuilding ? neonColors : warmColors;
        ctx.fillStyle = palette[Math.floor(Math.random() * palette.length)];
        const wx = padX + c * cellW + 4;
        const wy = padY + r * cellH + 5;
        ctx.fillRect(wx, wy, cellW - 8, cellH - 11);
      }
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
  }

  _createNeonSignTexture(hexColor, variant = 0) {
    if (typeof document === 'undefined' || !document.createElement) return null;
    const canvas = document.createElement('canvas');
    if (!canvas || !canvas.getContext) return null;

    canvas.width = 64;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, 64, 128);

    ctx.strokeStyle = hexColor;
    ctx.lineWidth = 5;
    ctx.strokeRect(5, 5, 54, 118);

    ctx.fillStyle = '#ffffff';
    if (variant === 0) {
      ctx.fillRect(16, 18, 32, 10);
      ctx.fillStyle = hexColor;
      ctx.fillRect(26, 34, 12, 26);
      ctx.fillRect(14, 68, 36, 10);
      ctx.fillRect(18, 88, 28, 18);
    } else if (variant === 1) {
      ctx.beginPath();
      ctx.arc(32, 36, 14, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = hexColor;
      ctx.fillRect(16, 62, 32, 8);
      ctx.fillRect(16, 78, 32, 8);
      ctx.fillRect(20, 94, 24, 14);
    } else {
      ctx.fillStyle = hexColor;
      ctx.fillRect(14, 20, 36, 14);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(18, 44, 28, 8);
      ctx.fillStyle = hexColor;
      ctx.fillRect(14, 62, 36, 22);
      ctx.fillRect(22, 94, 20, 12);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    return tex;
  }

  _initSharedMaterials() {
    const sunset = THEME_CONFIG.phases.sunset;
    const palette = THEME_CONFIG.neonPalette;

    this.poleMat = new THREE.MeshStandardMaterial({
      color: sunset.street.poleColor,
      roughness: 0.85,
      metalness: 0.15,
    });

    const houseWinTex = this._createBuildingWindowTexture(false);
    this.houseBodyMat = new THREE.MeshStandardMaterial({
      color: sunset.buildings.bodyColor,
      emissive: 0xffffff,
      emissiveMap: houseWinTex,
      emissiveIntensity: 0.0,
      roughness: 0.92,
    });

    const cityWinTex = this._createBuildingWindowTexture(true);
    this.cityBuildingMat = new THREE.MeshStandardMaterial({
      color: sunset.buildings.bodyColor,
      emissive: 0xffffff,
      emissiveMap: cityWinTex,
      emissiveIntensity: 0.0,
      roughness: 0.88,
    });

    this.houseRoofMat = new THREE.MeshStandardMaterial({
      color: sunset.buildings.roofColor,
      roughness: 0.9,
    });

    this.streetLampBulbMat = new THREE.MeshStandardMaterial({
      color: 0x241d1c,
      emissive: 0xffb84d,
      emissiveIntensity: 0.0,
      roughness: 0.3,
    });

    const neonEntries = [
      { color: palette.cyan, variant: 0 },
      { color: palette.magenta, variant: 1 },
      { color: palette.yellow, variant: 2 },
    ];
    this.neonSignMats = neonEntries.map((entry) => {
      const signTex = this._createNeonSignTexture(entry.color, entry.variant);
      return new THREE.MeshStandardMaterial({
        color: 0x0b0a14,
        emissive: entry.color,
        emissiveMap: signTex,
        emissiveIntensity: 0.0,
        roughness: 0.35,
        metalness: 0.2,
      });
    });

    this.normalWireMat = new THREE.MeshStandardMaterial({
      color: sunset.wires.normalColor,
      emissive: sunset.wires.normalEmissive,
      emissiveIntensity: sunset.wires.normalEmissiveIntensity,
      roughness: 0.45,
      metalness: 0.7,
    });

    this.highVoltageWireMat = new THREE.MeshStandardMaterial({
      color: sunset.wires.highVoltageBase,
      emissive: sunset.wires.highVoltageEmissive,
      emissiveIntensity: 2.0,
      roughness: 0.2,
      metalness: 0.5,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });

    this.highVoltageBeamMat = new THREE.MeshStandardMaterial({
      color: sunset.street.poleColor,
      roughness: 0.85,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    });

    this.insulatorCeramicMat = new THREE.MeshStandardMaterial({
      color: 0xf2f7ff,
      emissive: 0x5c85b8,
      emissiveIntensity: 0.65,
      roughness: 0.2,
      metalness: 0.3,
    });

    this.hazardYellowMat = new THREE.MeshStandardMaterial({
      color: 0xffdc00,
      emissive: 0xffa200,
      emissiveIntensity: 0.82,
      roughness: 0.35,
      metalness: 0.25,
    });

    this.hazardBlackMat = new THREE.MeshStandardMaterial({
      color: 0x111218,
      roughness: 0.6,
      metalness: 0.4,
    });

    this.warningLampMat = new THREE.MeshStandardMaterial({
      color: 0xff2a44,
      emissive: 0xff002b,
      emissiveIntensity: 2.4,
      roughness: 0.15,
      metalness: 0.1,
    });

    this.warningGlowMat = new THREE.MeshBasicMaterial({
      color: 0xff1e38,
      transparent: true,
      opacity: 0.48,
    });

    this.crowBodyMat = new THREE.MeshStandardMaterial({
      color: 0x07060d,
      emissive: 0x1a050c,
      emissiveIntensity: 0.35,
      roughness: 0.65,
      metalness: 0.2,
    });

    this.crowRedEyeMat = new THREE.MeshBasicMaterial({
      color: 0xff1a35,
    });

    this.crowAuraOutlineMat = new THREE.MeshBasicMaterial({
      color: 0xff2048,
      side: THREE.BackSide,
      transparent: true,
      opacity: 0.58,
    });

    this.crowAuraHaloMat = new THREE.MeshBasicMaterial({
      color: 0xff1e3c,
      transparent: true,
      opacity: 0.2,
    });

    this.gapCoreRedMat = new THREE.MeshBasicMaterial({
      color: 0xff2238,
    });

    this.gapHaloRedMat = new THREE.MeshBasicMaterial({
      color: 0xff3b2f,
      transparent: true,
      opacity: 0.52,
    });

    this.dangerBeaconMat = new THREE.MeshBasicMaterial({
      color: 0xff2442,
    });

    const groundGeo = new THREE.PlaneGeometry(120, 200);
    this.groundMat = new THREE.MeshStandardMaterial({
      color: sunset.street.groundColor,
      roughness: 0.95,
    });
    this.groundMesh = new THREE.Mesh(groundGeo, this.groundMat);
    this.groundMesh.rotation.x = -Math.PI / 2;
    this.groundMesh.position.set(0, 0, -75);
    this.scene.add(this.groundMesh);
  }

  /**
   * ライト数を HemisphereLight + DirectionalLight の「計2灯」に制限してシェーダー負荷を最小化
   */
  _initLightsAndSky() {
    const sunset = THEME_CONFIG.phases.sunset;

    this.scene.fog = new THREE.Fog(
      sunset.fog.color,
      sunset.fog.near,
      sunset.fog.far
    );

    // 1灯目：空と地面の両方から柔らかく照らす HemisphereLight
    this.hemiLight = new THREE.HemisphereLight(
      sunset.lights.hemiSkyColor,
      sunset.lights.hemiGroundColor,
      sunset.lights.hemiIntensity + sunset.lights.ambientIntensity * 0.65
    );
    this.scene.add(this.hemiLight);

    // 2灯目：立体感とリムライトを作る DirectionalLight（シャドウマップ完全無効）
    this.dirLight = new THREE.DirectionalLight(
      sunset.lights.dirColor,
      sunset.lights.dirIntensity
    );
    this.dirLight.castShadow = false;
    this.dirLight.position.set(0, 18, -80);
    this.scene.add(this.dirLight);

    this.skyUniforms = {
      uTopColor: { value: new THREE.Color(sunset.sky.topColor) },
      uMidColor: { value: new THREE.Color(sunset.sky.midColor) },
      uHorizonColor: { value: new THREE.Color(sunset.sky.horizonColor) },
      uSunColor: { value: new THREE.Color(sunset.sky.sunGlowColor) },
      uSunIntensity: { value: sunset.sky.sunIntensity },
    };

    const skyMat = new THREE.ShaderMaterial({
      uniforms: this.skyUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      fog: false,
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 uTopColor;
        uniform vec3 uMidColor;
        uniform vec3 uHorizonColor;
        uniform vec3 uSunColor;
        uniform float uSunIntensity;
        varying vec3 vWorldPos;

        void main() {
          vec3 dir = normalize(vWorldPos);
          float h = clamp(dir.y * 1.35 + 0.06, 0.0, 1.0);

          vec3 col = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.36, h));
          col = mix(col, uTopColor, smoothstep(0.32, 0.92, h));

          vec3 sunDir = normalize(vec3(0.0, 0.09, -1.0));
          float sunAmt = max(dot(dir, sunDir), 0.0);
          col += uSunColor * pow(sunAmt, 26.0) * 0.65 * uSunIntensity;
          col += uSunColor * smoothstep(0.9965, 0.9985, sunAmt) * 0.95 * uSunIntensity;

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    // camera.far (= fog.far ≒ 150) でクリップされないよう半径 128 + renderOrder 最背面に配置
    this.skyDome = new THREE.Mesh(new THREE.SphereGeometry(128, 22, 16), skyMat);
    this.skyDome.renderOrder = -10;
    this.skyDome.frustumCulled = false;
    this.scene.add(this.skyDome);
  }

  /**
   * 起動時に全チャンク・カラス・変圧器・断線判定オブジェクトを事前生成してプール化
   */
  _initObjectPools() {
    const perf = GAME_CONFIG.performance;
    const L = GAME_CONFIG.lanes.poleInterval;

    // 1. 街並みチャンクプール
    this.chunkPool = [];
    for (let i = 0; i < perf.chunkPoolSize; i++) {
      this.chunkPool.push(this._createPooledChunkSlot(L, perf.buildingsPerChunkSide));
    }

    // 2. カラス障害物プール
    this.crowPool = [];
    for (let i = 0; i < perf.obstaclePoolPerType; i++) {
      const mesh = this._createCrowMesh();
      mesh.visible = false;
      this.scene.add(mesh);
      this.crowPool.push({
        active: false,
        type: 'crow',
        tier: 'lower',
        lane: 0,
        chunkGroup: null,
        localZ: 0,
        mesh,
        justDodged: false,
        smashed: false,
        smashLife: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        rx: 0,
        ry: 0,
        animSeed: i * 1.37,
      });
    }

    // 3. 変圧器・碍子障害物プール
    this.insulatorPool = [];
    for (let i = 0; i < perf.obstaclePoolPerType; i++) {
      const mesh = this._createInsulatorMesh();
      mesh.visible = false;
      this.scene.add(mesh);
      this.insulatorPool.push({
        active: false,
        type: 'insulator',
        tier: 'lower',
        lane: 0,
        chunkGroup: null,
        localZ: 0,
        mesh,
        justDodged: false,
        smashed: false,
        smashLife: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        rx: 0,
        ry: 0,
        animSeed: i * 1.91,
      });
    }

    // 4. 断線ハザード判定オブジェクトプール
    this.gapHazardPool = [];
    for (let i = 0; i < perf.chunkPoolSize; i++) {
      this.gapHazardPool.push({
        active: false,
        type: 'gap',
        tier: 'lower',
        lane: 0,
        chunkGroup: null,
        localZ: -6.5,
        gapStartLocalZ: -6.5,
        gapEndLocalZ: -21.5,
        mesh: null,
        justDodged: false,
        smashed: false,
      });
    }
  }

  _createPooledChunkSlot(L, buildingsPerSide) {
    const lanesX = GAME_CONFIG.lanes.positionsX;
    const lowerY = GAME_CONFIG.lanes.lowerWireY;
    const upperY = GAME_CONFIG.lanes.upperWireY;
    const gapStartLocalZ = -6.5;
    const gapEndLocalZ = -21.5;

    const group = new THREE.Group();
    group.visible = false;
    this.scene.add(group);

    // 左右の電柱・トランス・街灯・電柱ネオン看板・腕金
    const poles = [];
    for (const side of [-1, 1]) {
      const px = side * 5.6;

      const poleMesh = new THREE.Mesh(this.geos.poleCyl, this.poleMat);
      poleMesh.position.set(px, 3.3, -0.5);
      group.add(poleMesh);

      const bucketMesh = new THREE.Mesh(this.geos.bucketCyl, this.poleMat);
      bucketMesh.position.set(px - side * 0.32, lowerY - 0.65, -0.5);
      group.add(bucketMesh);

      const lampArmMesh = new THREE.Mesh(this.geos.unitBox, this.poleMat);
      lampArmMesh.scale.set(0.9, 0.06, 0.06);
      lampArmMesh.position.set(px - side * 0.45, 3.1, -0.5);
      group.add(lampArmMesh);

      const lampBulbMesh = new THREE.Mesh(this.geos.unitSphere, this.streetLampBulbMat);
      lampBulbMesh.scale.setScalar(0.13);
      lampBulbMesh.position.set(px - side * 0.85, 3.04, -0.5);
      group.add(lampBulbMesh);

      const poleSignMesh = new THREE.Mesh(this.geos.unitBox, this.neonSignMats[0]);
      poleSignMesh.scale.set(0.08, 1.35, 0.52);
      poleSignMesh.position.set(px - side * 0.26, 2.2, -0.5);
      group.add(poleSignMesh);

      const armMesh = new THREE.Mesh(this.geos.unitBox, this.poleMat);
      armMesh.scale.set(2.6, 0.09, 0.11);
      armMesh.position.set(side * 4.4, lowerY + 0.02, -0.5);
      group.add(armMesh);

      poles.push({
        side,
        poleMesh,
        bucketMesh,
        lampArmMesh,
        lampBulbMesh,
        poleSignMesh,
      });
    }

    // 上段・高圧電線支持フレーム＆赤ビーコン
    const hvGroup = new THREE.Group();
    group.add(hvGroup);

    const topBeam = new THREE.Mesh(this.geos.unitBox, this.highVoltageBeamMat);
    topBeam.scale.set(11.6, 0.09, 0.09);
    topBeam.position.set(0, upperY + 1.05, -0.5);
    hvGroup.add(topBeam);

    const hvBeacons = [];
    for (const side of [-1, 1]) {
      const beacon = new THREE.Mesh(this.geos.unitSphere, this.dangerBeaconMat);
      beacon.scale.setScalar(0.18);
      beacon.position.set(side * 5.6, 9.52, -0.5);
      hvGroup.add(beacon);
      hvBeacons.push(beacon);
    }

    // 左右の建物スロット（共有Box/Cone/Planeのスケール変形のみで多様な街並みを表現）
    const houseSlots = [];
    for (const side of [-1, 1]) {
      for (let b = 0; b < buildingsPerSide; b++) {
        const houseGroup = new THREE.Group();
        group.add(houseGroup);

        const bodyMesh = new THREE.Mesh(this.geos.unitBox, this.houseBodyMat);
        houseGroup.add(bodyMesh);

        const roofMesh = new THREE.Mesh(this.geos.unitRoofCone, this.houseRoofMat);
        houseGroup.add(roofMesh);

        const wallSignMesh = new THREE.Mesh(this.geos.unitBox, this.neonSignMats[0]);
        houseGroup.add(wallSignMesh);

        const roofSignMesh = new THREE.Mesh(this.geos.unitPlane, this.neonSignMats[1]);
        houseGroup.add(roofSignMesh);

        houseSlots.push({
          side,
          index: b,
          houseGroup,
          bodyMesh,
          roofMesh,
          wallSignMesh,
          roofSignMesh,
        });
      }
    }

    // 下段3レーン電線（通常フル電線 ＋ 断線用分割電線＆赤発光端を事前構築して visible 切替）
    const lowerWireSlots = [];
    for (let lane = 0; lane < 3; lane++) {
      const lx = lanesX[lane];

      const fullWire = new THREE.Mesh(this.geos.unitWireCyl, this.normalWireMat);
      fullWire.scale.set(0.045, 0.045, L);
      fullWire.position.set(lx, lowerY, -L * 0.5);
      group.add(fullWire);

      const gapGroup = new THREE.Group();
      gapGroup.visible = false;
      group.add(gapGroup);

      const frontLen = Math.abs(gapStartLocalZ);
      const frontWire = new THREE.Mesh(this.geos.unitWireCyl, this.normalWireMat);
      frontWire.scale.set(0.045, 0.045, frontLen);
      frontWire.position.set(lx, lowerY, gapStartLocalZ * 0.5);
      gapGroup.add(frontWire);

      const backLen = Math.abs(-L - gapEndLocalZ);
      const backWire = new THREE.Mesh(this.geos.unitWireCyl, this.normalWireMat);
      backWire.scale.set(0.045, 0.045, backLen);
      backWire.position.set(lx, lowerY, (gapEndLocalZ - L) * 0.5);
      gapGroup.add(backWire);

      const haloNodes = [];
      for (const dir of [1, -1]) {
        const zPos = dir === 1 ? gapStartLocalZ : gapEndLocalZ;

        const stub = new THREE.Mesh(this.geos.stubWireCyl, this.normalWireMat);
        stub.position.set(lx, lowerY - 0.72, zPos - dir * 0.38);
        stub.rotation.x = dir * 0.5;
        gapGroup.add(stub);

        const collar = new THREE.Mesh(this.geos.unitCollarCyl, this.hazardYellowMat);
        collar.position.set(lx, lowerY, zPos + dir * 0.22);
        gapGroup.add(collar);

        const redCore = new THREE.Mesh(this.geos.unitSphere, this.gapCoreRedMat);
        redCore.scale.setScalar(0.28);
        redCore.position.set(lx, lowerY, zPos);
        gapGroup.add(redCore);

        const redHalo = new THREE.Mesh(this.geos.unitSphere, this.gapHaloRedMat);
        redHalo.scale.setScalar(0.62);
        redHalo.position.set(lx, lowerY, zPos);
        gapGroup.add(redHalo);
        haloNodes.push(redHalo);
      }

      lowerWireSlots.push({ fullWire, gapGroup, haloNodes });
    }

    // 上段3レーン高圧電線（visible の切り替えのみで再利用）
    const upperWireMeshes = [];
    for (let lane = 0; lane < 3; lane++) {
      const uw = new THREE.Mesh(this.geos.unitWireCyl, this.highVoltageWireMat);
      uw.scale.set(0.038, 0.038, L);
      uw.position.set(lanesX[lane], upperY, -L * 0.5);
      uw.visible = false;
      group.add(uw);
      upperWireMeshes.push(uw);
    }

    return {
      group,
      length: L,
      poles,
      hvGroup,
      hvBeacons,
      houseSlots,
      lowerWireSlots,
      upperWireMeshes,
      gapLane: -1,
      gapStartLocalZ,
      gapEndLocalZ,
      upperLaneFlags: [false, false, false],
    };
  }

  /**
   * 走行距離に応じて 3フェーズ (夕暮れ → マジックアワー → 夜のネオン街) をGCゼロで補間
   */
  applyThemeByDistance(distanceM) {
    const distCfg = THEME_CONFIG.distances;
    const phases = THEME_CONFIG.phases;
    const cols = this.phaseColors;

    let pA;
    let pB;
    let cA;
    let cB;
    let t = 0;

    if (!THEME_CONFIG.enableDynamicTransition || distanceM <= distCfg.sunsetEnd) {
      pA = phases.sunset;
      pB = phases.sunset;
      cA = cols.sunset;
      cB = cols.sunset;
      t = 0;
    } else if (distanceM <= distCfg.magicHourEnd) {
      pA = phases.sunset;
      pB = phases.magicHour;
      cA = cols.sunset;
      cB = cols.magicHour;
      t =
        (distanceM - distCfg.sunsetEnd) /
        Math.max(1, distCfg.magicHourEnd - distCfg.sunsetEnd);
    } else {
      pA = phases.magicHour;
      pB = phases.nightNeon;
      cA = cols.magicHour;
      cB = cols.nightNeon;
      t = THREE.MathUtils.clamp(
        (distanceM - distCfg.magicHourEnd) /
          Math.max(1, distCfg.nightNeonFull - distCfg.magicHourEnd),
        0,
        1
      );
    }

    const lerp = THREE.MathUtils.lerp;

    this.skyUniforms.uTopColor.value.lerpColors(cA.skyTop, cB.skyTop, t);
    this.skyUniforms.uMidColor.value.lerpColors(cA.skyMid, cB.skyMid, t);
    this.skyUniforms.uHorizonColor.value.lerpColors(cA.skyHorizon, cB.skyHorizon, t);
    this.skyUniforms.uSunColor.value.lerpColors(cA.sunGlow, cB.sunGlow, t);
    this.skyUniforms.uSunIntensity.value = lerp(pA.sky.sunIntensity, pB.sky.sunIntensity, t);

    this.scene.fog.color.lerpColors(cA.fog, cB.fog, t);
    this.scene.fog.near = lerp(pA.fog.near, pB.fog.near, t);
    this.scene.fog.far = lerp(pA.fog.far, pB.fog.far, t);

    // 2灯構成：HemisphereLight に環境光強度も統合
    this.hemiLight.color.lerpColors(cA.hemiSky, cB.hemiSky, t);
    this.hemiLight.groundColor.lerpColors(cA.hemiGround, cB.hemiGround, t);
    const ambInt = lerp(pA.lights.ambientIntensity, pB.lights.ambientIntensity, t);
    const hemiInt = lerp(pA.lights.hemiIntensity, pB.lights.hemiIntensity, t);
    this.hemiLight.intensity = hemiInt + ambInt * 0.65;

    this.dirLight.color.lerpColors(cA.dir, cB.dir, t);
    this.dirLight.intensity = lerp(pA.lights.dirIntensity, pB.lights.dirIntensity, t);

    this.houseBodyMat.color.lerpColors(cA.buildingBody, cB.buildingBody, t);
    this.cityBuildingMat.color.lerpColors(cA.buildingBody, cB.buildingBody, t);
    this.houseRoofMat.color.lerpColors(cA.buildingRoof, cB.buildingRoof, t);

    const winIntensity = lerp(
      pA.buildings.windowEmissiveIntensity,
      pB.buildings.windowEmissiveIntensity,
      t
    );
    const neonIntensity = lerp(
      pA.buildings.neonEmissiveIntensity,
      pB.buildings.neonEmissiveIntensity,
      t
    );
    this.houseBodyMat.emissiveIntensity = winIntensity;
    this.cityBuildingMat.emissiveIntensity = winIntensity * 1.12;
    this.streetLampBulbMat.emissiveIntensity = Math.min(1.6, winIntensity * 1.6);

    for (let i = 0; i < this.neonSignMats.length; i++) {
      this.neonSignMats[i].emissiveIntensity = neonIntensity;
    }

    this.groundMat.color.lerpColors(cA.ground, cB.ground, t);
    this.poleMat.color.lerpColors(cA.pole, cB.pole, t);
    this.highVoltageBeamMat.color.lerpColors(cA.pole, cB.pole, t);

    this.normalWireMat.color.lerpColors(cA.normalWire, cB.normalWire, t);
    this.normalWireMat.emissive.lerpColors(
      cA.normalWireEmissive,
      cB.normalWireEmissive,
      t
    );
    this.normalWireMat.emissiveIntensity = lerp(
      pA.wires.normalEmissiveIntensity,
      pB.wires.normalEmissiveIntensity,
      t
    );

    this.highVoltageWireMat.color.lerpColors(cA.hvBase, cB.hvBase, t);
    this.highVoltageWireMat.emissive.lerpColors(cA.hvEmissive, cB.hvEmissive, t);
    this.currentHvIntensityBoost = lerp(
      pA.wires.highVoltageIntensityBoost,
      pB.wires.highVoltageIntensityBoost,
      t
    );
  }

  /**
   * リトライ時リセット：オブジェクトの破棄・再生成は一切行わず、プール状態のみ初期化
   */
  reset() {
    for (let i = 0; i < this.chunkPool.length; i++) {
      this.chunkPool[i].group.visible = false;
    }
    for (let i = 0; i < this.crowPool.length; i++) {
      this._deactivateObstacle(this.crowPool[i]);
    }
    for (let i = 0; i < this.insulatorPool.length; i++) {
      this._deactivateObstacle(this.insulatorPool[i]);
    }
    for (let i = 0; i < this.gapHazardPool.length; i++) {
      this.gapHazardPool[i].active = false;
    }

    this.chunks.length = 0;
    this.obstacles.length = 0;

    this.chunkCounter = 0;
    this.distSinceLastSpawnZ = 0;
    this.nextSpawnTargetZ = this._rollNextSpawnDistanceZ(0);
    this.chunksSinceLastGap = 99;
    this.upperWireStreakRemaining = 0;
    this.upperWireActiveCount = 0;

    this.applyThemeByDistance(0);

    const L = GAME_CONFIG.lanes.poleInterval;
    let nextFrontZ = 16.0;
    for (let i = 0; i < this.chunkPool.length; i++) {
      const slot = this.chunkPool[i];
      this._configureChunkSlot(slot, nextFrontZ);
      this.chunks.push(slot);
      nextFrontZ -= L;
    }
  }

  _deactivateObstacle(obs) {
    obs.active = false;
    obs.smashed = false;
    obs.justDodged = false;
    obs.smashLife = 0;
    obs.chunkGroup = null;
    if (obs.mesh) {
      obs.mesh.visible = false;
      obs.mesh.rotation.set(0, 0, 0);
    }
  }

  _acquireObstacleFromPool(type) {
    const pool = type === 'crow' ? this.crowPool : this.insulatorPool;
    for (let i = 0; i < pool.length; i++) {
      if (!pool[i].active) {
        return pool[i];
      }
    }
    return null;
  }

  _acquireGapHazard() {
    for (let i = 0; i < this.gapHazardPool.length; i++) {
      if (!this.gapHazardPool[i].active) {
        return this.gapHazardPool[i];
      }
    }
    return null;
  }

  /**
   * プール済みチャンクスロットを再配置・再構成（new 生成ゼロ）
   */
  _configureChunkSlot(slot, frontZ) {
    const L = slot.length;
    const lanesX = GAME_CONFIG.lanes.positionsX;
    const lowerY = GAME_CONFIG.lanes.lowerWireY;
    const upperY = GAME_CONFIG.lanes.upperWireY;
    const bal = GAME_CONFIG.obstacleBalance;

    slot.group.position.z = frontZ;
    slot.group.visible = true;

    const idx = this.chunkCounter++;
    const worldTravelZ = idx * L;
    const estDistanceM = worldTravelZ * 0.45;
    const isSafeZone = worldTravelZ < bal.safeStartWorldZ;

    const difficultyRamp = THREE.MathUtils.clamp(
      (estDistanceM - bal.earlyCalmDistanceM) /
        Math.max(1, bal.fullDifficultyDistanceM - bal.earlyCalmDistanceM),
      0,
      1
    );

    // --- 1. 上段・高圧電線の出現制御 ---
    slot.upperLaneFlags[0] = false;
    slot.upperLaneFlags[1] = false;
    slot.upperLaneFlags[2] = false;
    let hasAnyUpper = false;

    if (!isSafeZone) {
      if (this.upperWireStreakRemaining > 0) {
        for (let i = 0; i < this.upperWireActiveCount; i++) {
          slot.upperLaneFlags[this.upperWireActiveLanes[i]] = true;
        }
        hasAnyUpper = this.upperWireActiveCount > 0;
        this.upperWireStreakRemaining--;
      } else if (idx % 4 === 2) {
        this.upperWireStreakRemaining = 1 + (Math.random() < 0.55 ? 1 : 0);
        const primaryLane = Math.floor(Math.random() * 3);
        this.upperWireActiveLanes[0] = primaryLane;
        this.upperWireActiveCount = 1;
        slot.upperLaneFlags[primaryLane] = true;

        if (Math.random() < 0.45) {
          const secondLane = (primaryLane + (Math.random() < 0.5 ? 1 : 2)) % 3;
          this.upperWireActiveLanes[1] = secondLane;
          this.upperWireActiveCount = 2;
          slot.upperLaneFlags[secondLane] = true;
        }
        hasAnyUpper = true;
      }
    }

    // --- 2. 断線レーンの決定 ---
    const { minDistZ, maxDistZ } = this._getSpawnBoundsZ(difficultyRamp);
    const distToGapStart = this.distSinceLastSpawnZ + Math.abs(slot.gapStartLocalZ);

    let gapLane = -1;
    this.chunksSinceLastGap++;
    const gapChance = THREE.MathUtils.lerp(
      bal.earlyGapChance,
      bal.lateGapChance,
      difficultyRamp
    );
    if (
      !isSafeZone &&
      estDistanceM >= bal.gapMinStartDistM &&
      this.chunksSinceLastGap >= bal.minChunksBetweenGaps &&
      distToGapStart >= minDistZ &&
      distToGapStart <= maxDistZ &&
      Math.random() < gapChance
    ) {
      gapLane = Math.floor(Math.random() * 3);
      this.chunksSinceLastGap = 0;
    }
    slot.gapLane = gapLane;

    // --- 3. プール済み電柱・建物の変形＆表示切り替え ---
    this._reconfigurePolesAndHouses(slot, hasAnyUpper, estDistanceM);

    // --- 4. 通常電線＆断線表示切り替え ---
    for (let lane = 0; lane < 3; lane++) {
      const wSlot = slot.lowerWireSlots[lane];
      const isGap = lane === gapLane;
      wSlot.fullWire.visible = !isGap;
      wSlot.gapGroup.visible = isGap;

      if (isGap) {
        const gapObs = this._acquireGapHazard();
        if (gapObs) {
          gapObs.active = true;
          gapObs.lane = lane;
          gapObs.chunkGroup = slot.group;
          gapObs.localZ = slot.gapStartLocalZ;
          gapObs.justDodged = false;
          gapObs.smashed = false;
          this.obstacles.push(gapObs);
        }
      }
    }

    // --- 5. 上段・高圧電線の表示切り替え ---
    for (let lane = 0; lane < 3; lane++) {
      slot.upperWireMeshes[lane].visible = slot.upperLaneFlags[lane];
    }

    // --- 6. プール済み障害物の配置 ---
    if (isSafeZone) {
      this.distSinceLastSpawnZ = 0;
      this.nextSpawnTargetZ = this._rollNextSpawnDistanceZ(0);
    } else {
      this._populateChunkObstacles(
        slot,
        L,
        lanesX,
        lowerY,
        upperY,
        gapLane,
        hasAnyUpper,
        estDistanceM,
        difficultyRamp
      );
    }
  }

  _reconfigurePolesAndHouses(slot, hasHighVoltage, estDistanceM) {
    const poleHeight = hasHighVoltage ? 9.4 : 6.6;
    const urbanRatio = THREE.MathUtils.clamp((estDistanceM - 250) / 550, 0, 1);

    for (let i = 0; i < slot.poles.length; i++) {
      const p = slot.poles[i];
      p.poleMesh.scale.set(1, poleHeight, 1);
      p.poleMesh.position.y = poleHeight * 0.5;
      p.bucketMesh.visible = Math.random() < 0.6;

      const hasLamp = Math.random() < 0.55;
      p.lampArmMesh.visible = hasLamp;
      p.lampBulbMesh.visible = hasLamp;

      const hasSign = Math.random() < 0.28 + urbanRatio * 0.32;
      p.poleSignMesh.visible = hasSign;
      if (hasSign) {
        p.poleSignMesh.material =
          this.neonSignMats[Math.floor(Math.random() * this.neonSignMats.length)];
      }
    }

    slot.hvGroup.visible = hasHighVoltage;
    if (hasHighVoltage) {
      for (let i = 0; i < slot.hvBeacons.length; i++) {
        slot.hvBeacons[i].position.y = poleHeight + 0.12;
      }
    }

    for (let i = 0; i < slot.houseSlots.length; i++) {
      const hs = slot.houseSlots[i];
      const side = hs.side;
      const isNeonTower = Math.random() < 0.22 + urbanRatio * 0.58;

      const w = 5.6 + Math.random() * 3.6;
      const d = 9.2 + Math.random() * 3.2;
      const h = isNeonTower ? 7.5 + Math.random() * 8.5 : 4.4 + Math.random() * 4.6;
      const bx = side * (9.5 + w * 0.5 + Math.random() * 2.0);
      const bz = -6.5 - hs.index * 13.5 + (Math.random() - 0.5) * 1.4;

      hs.houseGroup.position.set(bx, 0, bz);
      hs.bodyMesh.material = isNeonTower ? this.cityBuildingMat : this.houseBodyMat;
      hs.bodyMesh.scale.set(w, h, d);
      hs.bodyMesh.position.set(0, h * 0.5, 0);

      const showRoof = !isNeonTower && Math.random() < 0.78;
      hs.roofMesh.visible = showRoof;
      if (showRoof) {
        const roofH = 1.4 + Math.random() * 0.9;
        const roofR = Math.max(w, d) * 0.68;
        hs.roofMesh.scale.set(roofR, roofH, roofR);
        hs.roofMesh.position.set(0, h + roofH * 0.48, 0);
      }

      const showWallSign = isNeonTower || Math.random() < 0.35;
      hs.wallSignMesh.visible = showWallSign;
      if (showWallSign) {
        const signH = 2.2 + Math.random() * 2.4;
        const signW = 0.85 + Math.random() * 0.45;
        hs.wallSignMesh.material =
          this.neonSignMats[Math.floor(Math.random() * this.neonSignMats.length)];
        hs.wallSignMesh.scale.set(signW, signH, 0.14);
        hs.wallSignMesh.position.set(
          -side * (w * 0.5 + signW * 0.46),
          Math.min(h - signH * 0.55, 3.6 + Math.random() * 3.8),
          (Math.random() - 0.5) * (d * 0.45)
        );
      }

      const showRoofSign = isNeonTower && Math.random() < 0.5;
      hs.roofSignMesh.visible = showRoofSign;
      if (showRoofSign) {
        hs.roofSignMesh.material =
          this.neonSignMats[Math.floor(Math.random() * this.neonSignMats.length)];
        hs.roofSignMesh.scale.set(3.8, 1.35, 1);
        hs.roofSignMesh.position.set(-side * (w * 0.42), h + 0.72, 0);
        hs.roofSignMesh.rotation.y = side > 0 ? -Math.PI * 0.35 : Math.PI * 0.35;
      }
    }
  }

  _getSpawnBoundsZ(difficultyRamp) {
    const bal = GAME_CONFIG.obstacleBalance;
    const minDistZ = THREE.MathUtils.lerp(
      bal.minSpawnDistStartZ,
      bal.minSpawnDistEndZ,
      difficultyRamp
    );
    const maxDistZ = THREE.MathUtils.lerp(
      bal.maxSpawnDistStartZ,
      bal.maxSpawnDistEndZ,
      difficultyRamp
    );
    return { minDistZ, maxDistZ };
  }

  _rollNextSpawnDistanceZ(difficultyRamp) {
    const { minDistZ, maxDistZ } = this._getSpawnBoundsZ(difficultyRamp);
    return minDistZ + Math.random() * Math.max(0.1, maxDistZ - minDistZ);
  }

  _populateChunkObstacles(
    slot,
    L,
    lanesX,
    lowerY,
    upperY,
    gapLane,
    hasAnyUpper,
    estDistanceM,
    difficultyRamp
  ) {
    const bal = GAME_CONFIG.obstacleBalance;

    if (gapLane !== -1) {
      if (estDistanceM >= bal.twoLaneBlockStartDistM && Math.random() < 0.35) {
        const altA = (gapLane + 1) % 3;
        const altB = (gapLane + 2) % 3;
        const targetLane = Math.random() < 0.5 ? altA : altB;
        this._activatePooledObstacle(
          slot.group,
          targetLane,
          'lower',
          lanesX[targetLane],
          lowerY,
          -14.0
        );
      }

      this.distSinceLastSpawnZ = L + slot.gapEndLocalZ;
      this.nextSpawnTargetZ = this._rollNextSpawnDistanceZ(difficultyRamp);
      return;
    }

    for (let z = -1.0; z >= -L; z -= 1.0) {
      this.distSinceLastSpawnZ += 1.0;

      if (this.distSinceLastSpawnZ < this.nextSpawnTargetZ) continue;
      if (z < -(L - 1.5)) continue;

      const placeZ = Math.min(z, -1.5);

      let blockerCount = 1;
      if (
        estDistanceM >= bal.twoLaneBlockStartDistM &&
        Math.random() < difficultyRamp * bal.twoLaneBlockMaxChance
      ) {
        blockerCount = 2;
      }

      // 配列生成なしの軽量レーン抽選
      const firstLane = Math.floor(Math.random() * 3);
      this._activatePooledObstacle(
        slot.group,
        firstLane,
        'lower',
        lanesX[firstLane],
        lowerY,
        placeZ
      );

      if (blockerCount === 2) {
        const secondLane = (firstLane + (Math.random() < 0.5 ? 1 : 2)) % 3;
        this._activatePooledObstacle(
          slot.group,
          secondLane,
          'lower',
          lanesX[secondLane],
          lowerY,
          placeZ
        );
      }

      if (hasAnyUpper && estDistanceM >= 160 && Math.random() < 0.25) {
        for (let ul = 0; ul < 3; ul++) {
          if (slot.upperLaneFlags[ul]) {
            this._activatePooledObstacle(
              slot.group,
              ul,
              'upper',
              lanesX[ul],
              upperY,
              placeZ
            );
            break;
          }
        }
      }

      this.distSinceLastSpawnZ = placeZ - z;
      this.nextSpawnTargetZ = this._rollNextSpawnDistanceZ(difficultyRamp);
    }
  }

  _activatePooledObstacle(chunkGroup, lane, tier, x, y, localZ) {
    const obsType = Math.random() < 0.52 ? 'crow' : 'insulator';
    const obs = this._acquireObstacleFromPool(obsType);
    if (!obs) return;

    obs.active = true;
    obs.tier = tier;
    obs.lane = lane;
    obs.chunkGroup = chunkGroup;
    obs.localZ = localZ;
    obs.justDodged = false;
    obs.smashed = false;
    obs.smashLife = 0;

    obs.mesh.visible = true;
    obs.mesh.rotation.set(0, 0, 0);
    obs.mesh.position.set(x, y, chunkGroup.position.z + localZ);

    this.obstacles.push(obs);
  }

  /**
   * 変圧器・碍子メッシュ構築（起動時プール生成用：すべて共有ジオメトリ・共有マテリアルを使用）
   */
  _createInsulatorMesh() {
    const g = new THREE.Group();
    g.scale.setScalar(1.28);

    const stripeHeights = [0.28, 0.26, 0.28, 0.26, 0.28];
    let curY = -0.72;
    for (let idx = 0; idx < stripeHeights.length; idx++) {
      const h = stripeHeights[idx];
      const mat = idx % 2 === 0 ? this.hazardYellowMat : this.hazardBlackMat;
      const band = new THREE.Mesh(this.geos.insulatorBandCyl, mat);
      band.scale.set(1, h, 1);
      band.position.set(0, curY + h * 0.5, 0);
      curY += h;
      g.add(band);
    }

    const crossBar = new THREE.Mesh(this.geos.unitBox, this.hazardYellowMat);
    crossBar.scale.set(1.16, 0.16, 0.36);
    crossBar.position.set(0, 0.02, 0);
    g.add(crossBar);

    for (const ox of [-0.24, 0.24]) {
      for (let r = 0; r < 3; r++) {
        const ring = new THREE.Mesh(
          this.geos.insulatorRingCyls[r],
          this.insulatorCeramicMat
        );
        ring.position.set(ox, 0.68 + r * 0.15, 0);
        g.add(ring);
      }
    }

    const lampBulb = new THREE.Mesh(this.geos.unitSphere, this.warningLampMat);
    lampBulb.scale.setScalar(0.22);
    lampBulb.position.set(0, 0.15, 0.48);
    g.add(lampBulb);

    const lampHalo = new THREE.Mesh(this.geos.unitSphere, this.warningGlowMat);
    lampHalo.scale.setScalar(0.44);
    lampHalo.position.set(0, 0.15, 0.48);
    g.add(lampHalo);

    g.userData.lampHalo = lampHalo;
    return g;
  }

  /**
   * カラスメッシュ構築（起動時プール生成用：すべて共有ジオメトリ・共有マテリアルを使用）
   */
  _createCrowMesh() {
    const g = new THREE.Group();
    g.scale.setScalar(1.36);

    const body = new THREE.Mesh(this.geos.crowBodyCone, this.crowBodyMat);
    body.position.set(0, 0.28, 0.05);
    body.rotation.x = -0.55;
    g.add(body);

    const bodyOutline = new THREE.Mesh(this.geos.crowBodyCone, this.crowAuraOutlineMat);
    bodyOutline.position.copy(body.position);
    bodyOutline.rotation.copy(body.rotation);
    bodyOutline.scale.setScalar(1.22);
    g.add(bodyOutline);

    const head = new THREE.Mesh(this.geos.crowHeadSphere, this.crowBodyMat);
    head.position.set(0, 0.62, 0.28);
    g.add(head);

    const headOutline = new THREE.Mesh(this.geos.crowHeadSphere, this.crowAuraOutlineMat);
    headOutline.position.copy(head.position);
    headOutline.scale.setScalar(1.24);
    g.add(headOutline);

    const beak = new THREE.Mesh(this.geos.crowBeakCone, this.hazardYellowMat);
    beak.position.set(0, 0.6, 0.56);
    g.add(beak);

    for (const sx of [-0.13, 0.13]) {
      const eye = new THREE.Mesh(this.geos.crowEyeSphere, this.crowRedEyeMat);
      eye.position.set(sx, 0.67, 0.46);
      g.add(eye);
    }

    const auraSphere = new THREE.Mesh(this.geos.crowAuraSphere, this.crowAuraHaloMat);
    auraSphere.position.set(0, 0.42, 0.14);
    g.add(auraSphere);

    const leftWing = new THREE.Mesh(this.geos.crowWingBox, this.crowBodyMat);
    leftWing.position.set(-0.46, 0.4, 0.02);
    leftWing.rotation.z = 0.25;
    g.add(leftWing);

    const rightWing = new THREE.Mesh(this.geos.crowWingBox, this.crowBodyMat);
    rightWing.position.set(0.46, 0.4, 0.02);
    rightWing.rotation.z = -0.25;
    g.add(rightWing);

    g.userData.leftWing = leftWing;
    g.userData.rightWing = rightWing;

    return g;
  }

  /**
   * サンダーブースト吹き飛ばし演出（new Vector3 や add/remove なしでそのまま飛翔モードへ遷移）
   */
  smashObstacle(obs, currentSpeed) {
    if (obs.smashed || !obs.mesh) return;
    obs.smashed = true;
    obs.smashLife = 1.05;

    const sideDir = (Math.random() < 0.5 ? -1 : 1) * (8 + Math.random() * 12);
    obs.vx = sideDir;
    obs.vy = 12 + Math.random() * 8;
    obs.vz = -currentSpeed * 1.45 - 18;
    obs.rx = (Math.random() - 0.5) * 22;
    obs.ry = (Math.random() - 0.5) * 22;
  }

  hasLowerWireAt(lane, worldZ = 0) {
    for (let i = 0; i < this.chunks.length; i++) {
      const c = this.chunks[i];
      const frontZ = c.group.position.z;
      const backZ = frontZ - c.length;
      if (worldZ <= frontZ && worldZ >= backZ) {
        if (c.gapLane !== lane) return true;
        const localZ = worldZ - frontZ;
        if (localZ < c.gapStartLocalZ - 0.2 && localZ > c.gapEndLocalZ + 0.2) {
          return false;
        }
        return true;
      }
    }
    return true;
  }

  hasUpperWireAt(lane, worldZ = 0) {
    for (let i = 0; i < this.chunks.length; i++) {
      const c = this.chunks[i];
      const frontZ = c.group.position.z;
      const backZ = frontZ - c.length;
      if (worldZ <= frontZ && worldZ >= backZ) {
        return c.upperLaneFlags[lane];
      }
    }
    return false;
  }

  /**
   * 毎フレーム更新：GC発生ゼロでプール済みチャンクと障害物を循環更新
   */
  update(dt, elapsed, currentSpeed, totalDistanceM) {
    const dz = currentSpeed * dt;
    const cleanupZ = GAME_CONFIG.spawner.cleanupBehindDist;

    if (THEME_CONFIG.enableDynamicTransition) {
      this.applyThemeByDistance(totalDistanceM);
    }

    const pulse = 0.5 + 0.5 * Math.sin(elapsed * 14.0);
    const fastBlink = 0.5 + 0.5 * Math.sin(elapsed * 22.0);

    this.highVoltageWireMat.emissiveIntensity =
      1.35 + pulse * 1.4 + this.currentHvIntensityBoost;
    this.warningLampMat.emissiveIntensity = 0.6 + fastBlink * 2.8;
    this.warningGlowMat.opacity = 0.16 + fastBlink * 0.55;
    this.crowAuraHaloMat.opacity = 0.14 + pulse * 0.18;
    this.gapHaloRedMat.opacity = 0.35 + fastBlink * 0.45;

    // 1. 全チャンクをスクロール ＆ 断線箇所の火花演出
    for (let i = 0; i < this.chunks.length; i++) {
      const c = this.chunks[i];
      c.group.position.z += dz;

      if (c.gapLane !== -1) {
        const wSlot = c.lowerWireSlots[c.gapLane];
        const haloScale = 0.52 + fastBlink * 0.28;
        for (let h = 0; h < wSlot.haloNodes.length; h++) {
          wSlot.haloNodes[h].scale.setScalar(haloScale);
        }

        if (Math.random() < 0.72) {
          const gx = GAME_CONFIG.lanes.positionsX[c.gapLane];
          const gy = GAME_CONFIG.lanes.lowerWireY;
          const gz1 = c.group.position.z + c.gapStartLocalZ;
          const gz2 = c.group.position.z + c.gapEndLocalZ;

          if (gz1 > -110 && gz1 < 6) {
            this.sparkSystem.emit({
              x: gx,
              y: gy,
              z: gz1,
              count: 2,
              colorHex: 0xff2a44,
              altColorHex: 0xffe64d,
              spread: 4.6,
              backwardSpeed: 3.5,
              upwardBias: 2.5,
              scale: 1.5,
              life: 0.28,
            });
          }
          if (gz2 > -110 && gz2 < 6 && Math.random() < 0.5) {
            this.sparkSystem.emit({
              x: gx,
              y: gy,
              z: gz2,
              count: 2,
              colorHex: 0xff5522,
              altColorHex: 0xffffff,
              spread: 4.0,
              backwardSpeed: 3.0,
              upwardBias: 2.2,
              scale: 1.3,
              life: 0.25,
            });
          }
        }
      }
    }

    // 2. アクティブ障害物の座標追従・アニメ・吹き飛ばし・プール返却（filter不使用のインプレース削除）
    for (let i = this.obstacles.length - 1; i >= 0; i--) {
      const obs = this.obstacles[i];

      if (obs.type === 'gap') {
        const gapEndWorldZ = obs.chunkGroup.position.z + obs.gapEndLocalZ;
        if (gapEndWorldZ > cleanupZ) {
          obs.active = false;
          this.obstacles.splice(i, 1);
        }
        continue;
      }

      if (obs.smashed) {
        obs.smashLife -= dt;
        if (obs.smashLife <= 0) {
          this._deactivateObstacle(obs);
          this.obstacles.splice(i, 1);
          continue;
        }
        obs.vy -= 24 * dt;
        obs.mesh.position.x += obs.vx * dt;
        obs.mesh.position.y += obs.vy * dt;
        obs.mesh.position.z += obs.vz * dt;
        obs.mesh.rotation.x += obs.rx * dt;
        obs.mesh.rotation.y += obs.ry * dt;
        continue;
      }

      const worldZ = obs.chunkGroup.position.z + obs.localZ;
      if (worldZ > cleanupZ) {
        this._deactivateObstacle(obs);
        this.obstacles.splice(i, 1);
        continue;
      }

      obs.mesh.position.z = worldZ;

      if (obs.type === 'crow') {
        const flap = Math.sin(elapsed * 11 + obs.animSeed) * 0.46;
        obs.mesh.userData.leftWing.rotation.z = 0.25 + flap;
        obs.mesh.userData.rightWing.rotation.z = -0.25 - flap;
      } else if (obs.type === 'insulator' && obs.mesh.userData.lampHalo) {
        const localBlink = 0.36 + 0.2 * Math.sin(elapsed * 22 + obs.animSeed);
        obs.mesh.userData.lampHalo.scale.setScalar(localBlink);
      }
    }

    // 3. カメラ後方へ通り過ぎたチャンクを破棄せずそのまま最奥へリサイクル再配置
    while (
      this.chunks.length > 0 &&
      this.chunks[0].group.position.z - this.chunks[0].length > cleanupZ
    ) {
      const recycledSlot = this.chunks.shift();
      const lastChunk = this.chunks[this.chunks.length - 1];
      const nextFrontZ = lastChunk.group.position.z - lastChunk.length;
      this._configureChunkSlot(recycledSlot, nextFrontZ);
      this.chunks.push(recycledSlot);
    }
  }
}
