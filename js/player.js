/**
 * ============================================================================
 * プレイヤーキャラクター（ローポリ・サイバーフックランナー）＆ 火花パーティクル
 * ============================================================================
 * スマホ60fps安定化のため：
 * - PointLight を使わず emissive / MeshBasicMaterial のみで発光表現
 * - ジオメトリ共有＆作業用 THREE.Color 事前確保で毎フレームの new 生成ゼロ
 * - 火花パーティクルは THREE.InstancedMesh により全粒子を「1ドローコール」で描画
 */

class PlayerRig {
  constructor(scene) {
    this.group = new THREE.Group();
    scene.add(this.group);

    this.bodyPivot = new THREE.Group();
    this.group.add(this.bodyPivot);

    // 毎フレームの new THREE.Color() を防ぐ事前確保カラー
    this._colCellDark = new THREE.Color(0x162436);
    this._colCellCyan = new THREE.Color(0x2ef2e6);
    this._colCellHv = new THREE.Color(0xff476f);

    this._buildCharacter();
    this._buildBoostAura();
  }

  _buildCharacter() {
    this.darkArmorMat = new THREE.MeshStandardMaterial({
      color: 0x1c2033,
      emissive: 0x0b2236,
      emissiveIntensity: 0.3,
      roughness: 0.45,
      metalness: 0.65,
    });
    this.accentMat = new THREE.MeshStandardMaterial({
      color: 0x364163,
      emissive: 0x12324d,
      emissiveIntensity: 0.35,
      roughness: 0.35,
      metalness: 0.75,
    });
    const hookMetalMat = new THREE.MeshStandardMaterial({
      color: 0xd8e8ff,
      emissive: 0x186899,
      emissiveIntensity: 0.75,
      roughness: 0.2,
      metalness: 0.9,
    });

    // --- 1. 電線フック (原点 0,0,0 が電線との接点) ---
    this.hookGroup = new THREE.Group();
    this.bodyPivot.add(this.hookGroup);

    const hookCurveGeo = new THREE.TorusGeometry(0.16, 0.048, 8, 12, Math.PI * 1.25);
    const hookClaw = new THREE.Mesh(hookCurveGeo, hookMetalMat);
    hookClaw.position.set(0, 0.04, 0);
    hookClaw.rotation.y = Math.PI * 0.5;
    hookClaw.rotation.z = Math.PI * 0.15;
    this.hookGroup.add(hookClaw);

    this.contactGlowMat = new THREE.MeshBasicMaterial({
      color: 0x4deeea,
      transparent: true,
      opacity: 0.9,
    });
    this.contactGlow = new THREE.Mesh(
      new THREE.SphereGeometry(0.11, 7, 7),
      this.contactGlowMat
    );
    this.contactGlow.position.set(0, -0.01, 0);
    this.hookGroup.add(this.contactGlow);

    const shaftGeo = new THREE.CylinderGeometry(0.036, 0.045, 0.52, 6);
    const shaft = new THREE.Mesh(shaftGeo, this.accentMat);
    shaft.position.set(0.1, -0.26, 0);
    shaft.rotation.z = -0.2;
    this.hookGroup.add(shaft);

    // --- 2. キャラクター本体 ---
    this.charaRoot = new THREE.Group();
    this.charaRoot.position.set(0, -0.88, 0);
    this.bodyPivot.add(this.charaRoot);

    const torsoGeo = new THREE.CylinderGeometry(0.24, 0.17, 0.58, 6);
    const torso = new THREE.Mesh(torsoGeo, this.darkArmorMat);
    this.charaRoot.add(torso);

    const headGroup = new THREE.Group();
    headGroup.position.set(0, 0.43, -0.04);
    this.charaRoot.add(headGroup);

    const headGeo = new THREE.OctahedronGeometry(0.21, 1);
    const head = new THREE.Mesh(headGeo, this.darkArmorMat);
    head.scale.set(0.95, 1.0, 1.08);
    headGroup.add(head);

    const visorMat = new THREE.MeshBasicMaterial({ color: 0x4deeea });
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.08, 0.18), visorMat);
    visor.position.set(0, 0.02, -0.14);
    headGroup.add(visor);

    this.scarfMat = new THREE.MeshBasicMaterial({
      color: 0xff4d6d,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.9,
    });
    const scarfGeo = new THREE.PlaneGeometry(0.22, 0.72, 1, 3);
    scarfGeo.translate(0, -0.36, 0);
    this.scarf = new THREE.Mesh(scarfGeo, this.scarfMat);
    this.scarf.position.set(0, 0.28, 0.16);
    this.scarf.rotation.x = Math.PI * 0.42;
    this.charaRoot.add(this.scarf);

    const armGeo = new THREE.CylinderGeometry(0.06, 0.05, 0.5, 6);
    const rightArm = new THREE.Mesh(armGeo, this.accentMat);
    rightArm.position.set(0.18, 0.42, -0.02);
    rightArm.rotation.z = 0.14;
    this.charaRoot.add(rightArm);

    this.leftArm = new THREE.Mesh(armGeo, this.accentMat);
    this.leftArm.position.set(-0.27, 0.06, 0.08);
    this.leftArm.rotation.z = 0.55;
    this.leftArm.rotation.x = 0.35;
    this.charaRoot.add(this.leftArm);

    // 両脚は同一ジオメトリを共有
    const legGeo = new THREE.CylinderGeometry(0.072, 0.05, 0.56, 6);
    this.leftLeg = new THREE.Mesh(legGeo, this.darkArmorMat);
    this.leftLeg.position.set(-0.11, -0.5, 0.15);
    this.leftLeg.rotation.x = 0.48;
    this.charaRoot.add(this.leftLeg);

    this.rightLeg = new THREE.Mesh(legGeo, this.darkArmorMat);
    this.rightLeg.position.set(0.11, -0.46, 0.24);
    this.rightLeg.rotation.x = 0.72;
    this.charaRoot.add(this.rightLeg);

    // --- 3. 背中の充電連動バッテリーパック (PointLight不要の自発光設計) ---
    this.batteryPack = new THREE.Group();
    this.batteryPack.position.set(0, 0.02, 0.21);
    this.charaRoot.add(this.batteryPack);

    const caseGeo = new THREE.BoxGeometry(0.32, 0.48, 0.14);
    const caseMat = new THREE.MeshStandardMaterial({
      color: 0x0d101c,
      roughness: 0.4,
      metalness: 0.85,
    });
    const batteryCase = new THREE.Mesh(caseGeo, caseMat);
    this.batteryPack.add(batteryCase);

    // 5段階セグメントLEDバー（1つのジオメトリを5セルで共有）
    this.batteryCells = [];
    const cellGeo = new THREE.BoxGeometry(0.22, 0.064, 0.045);
    const cellCount = 5;
    for (let i = 0; i < cellCount; i++) {
      const cellMat = new THREE.MeshBasicMaterial({ color: 0x182232 });
      const cell = new THREE.Mesh(cellGeo, cellMat);
      cell.position.set(0, -0.165 + i * 0.082, 0.062);
      this.batteryPack.add(cell);
      this.batteryCells.push({ mesh: cell, mat: cellMat });
    }

    this.batteryFullHaloMat = new THREE.MeshBasicMaterial({
      color: 0x5efcff,
      transparent: true,
      opacity: 0.0,
      wireframe: true,
    });
    this.batteryFullHalo = new THREE.Mesh(
      new THREE.BoxGeometry(0.38, 0.54, 0.18),
      this.batteryFullHaloMat
    );
    this.batteryPack.add(this.batteryFullHalo);
  }

  _buildBoostAura() {
    this.boostAuraGroup = new THREE.Group();
    this.boostAuraGroup.position.set(0, -0.75, 0);
    this.boostAuraGroup.visible = false;
    this.bodyPivot.add(this.boostAuraGroup);

    const outerMat = new THREE.MeshBasicMaterial({
      color: 0x4ef8ff,
      wireframe: true,
      transparent: true,
      opacity: 0.75,
    });
    this.auraOuterMat = outerMat;
    this.auraShell1 = new THREE.Mesh(new THREE.IcosahedronGeometry(0.92, 1), outerMat);
    this.boostAuraGroup.add(this.auraShell1);

    const innerMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      wireframe: true,
      transparent: true,
      opacity: 0.55,
    });
    this.auraInnerMat = innerMat;
    this.auraShell2 = new THREE.Mesh(new THREE.OctahedronGeometry(0.68, 1), innerMat);
    this.boostAuraGroup.add(this.auraShell2);
  }

  update({
    dt,
    elapsed,
    x,
    y,
    lateralVel,
    isHooked,
    isHighVoltage,
    isOverheating,
    chargePercent,
    isBoosting,
    isBoostEnding = false,
    boostTimeLeft = 0,
  }) {
    this.group.position.set(x, y, 0);

    const targetRoll = THREE.MathUtils.clamp(-lateralVel * 0.038, -0.52, 0.52);
    this.bodyPivot.rotation.z = THREE.MathUtils.lerp(
      this.bodyPivot.rotation.z,
      targetRoll,
      Math.min(1, dt * 14)
    );

    const targetPitch = isBoosting ? -0.34 : isHooked ? -0.18 : 0.12;
    this.charaRoot.rotation.x = THREE.MathUtils.lerp(
      this.charaRoot.rotation.x,
      targetPitch,
      Math.min(1, dt * 10)
    );

    this.scarf.rotation.x = Math.PI * 0.44 + Math.sin(elapsed * 24) * 0.14;
    this.scarf.rotation.z = Math.cos(elapsed * 19) * 0.1;
    this.leftLeg.rotation.x = 0.48 + Math.sin(elapsed * 16) * 0.06;
    this.rightLeg.rotation.x = 0.72 + Math.cos(elapsed * 16) * 0.06;

    this.contactGlow.visible = isHooked || isBoosting;
    if (isBoosting) {
      this.contactGlowMat.color.setHex(0xffffff);
      this.contactGlow.scale.setScalar(1.5 + Math.sin(elapsed * 45) * 0.35);
    } else if (isHighVoltage) {
      this.contactGlowMat.color.setHex(isOverheating ? 0xff2244 : 0xff6680);
      this.contactGlow.scale.setScalar(1.25 + Math.sin(elapsed * 35) * 0.25);
    } else {
      this.contactGlowMat.color.setHex(0x4deeea);
      this.contactGlow.scale.setScalar(1.0 + Math.sin(elapsed * 28) * 0.18);
    }

    // --- 背中のバッテリーゲージ更新 (GCゼロ) ---
    const cellCount = this.batteryCells.length;
    const isFull = chargePercent >= 100;
    const pulse = 0.5 + 0.5 * Math.sin(elapsed * 16);

    for (let i = 0; i < cellCount; i++) {
      const cellThreshold = (i / cellCount) * 100;
      const nextThreshold = ((i + 1) / cellCount) * 100;
      const cell = this.batteryCells[i];

      if (isBoosting) {
        if (isBoostEnding) {
          const warnBlinkOn = Math.floor(elapsed * (boostTimeLeft <= 1.0 ? 18 : 10)) % 2 === 0;
          cell.mat.color.setHex(warnBlinkOn ? 0xffb833 : 0x3a2410);
        } else {
          cell.mat.color.setHex(
            i % 2 === Math.floor(elapsed * 20) % 2 ? 0xffffff : 0x38f2ff
          );
        }
      } else if (isOverheating && Math.floor(elapsed * 18) % 2 === 0) {
        cell.mat.color.setHex(0xff1e38);
      } else if (chargePercent >= nextThreshold || isFull) {
        if (isFull) {
          cell.mat.color.setHex(pulse > 0.5 ? 0xffffff : 0x3df5ff);
        } else if (isHighVoltage) {
          cell.mat.color.setHex(0xff5e7e);
        } else {
          cell.mat.color.setHex(0x2ef2e6);
        }
      } else if (chargePercent > cellThreshold) {
        const ratio = (chargePercent - cellThreshold) / (100 / cellCount);
        cell.mat.color.lerpColors(
          this._colCellDark,
          isHighVoltage ? this._colCellHv : this._colCellCyan,
          ratio
        );
      } else {
        cell.mat.color.setHex(0x141b29);
      }
    }

    // PointLight の代わりにアーマーの emissive とハロー枠で充電発光を表現
    if (isBoosting) {
      if (isBoostEnding) {
        const blinkFreq = boostTimeLeft <= 1.0 ? 20 : 11;
        const blinkOn = Math.floor(elapsed * blinkFreq) % 2 === 0;
        this.batteryFullHaloMat.color.setHex(0xffb833);
        this.batteryFullHaloMat.opacity = blinkOn ? 0.85 : 0.15;
        this.batteryFullHalo.scale.setScalar(1.06);
        this.darkArmorMat.emissive.setHex(blinkOn ? 0x6b4510 : 0x1c6b88);
        this.darkArmorMat.emissiveIntensity = blinkOn ? 0.8 : 0.4;
      } else {
        this.batteryFullHaloMat.color.setHex(0x5efcff);
        this.batteryFullHaloMat.opacity = 0.85;
        this.batteryFullHalo.scale.setScalar(1.08 + Math.sin(elapsed * 30) * 0.08);
        this.darkArmorMat.emissive.setHex(0x1c6b88);
        this.darkArmorMat.emissiveIntensity = 0.85;
      }
    } else if (isFull) {
      this.batteryFullHaloMat.opacity = 0.35 + pulse * 0.55;
      this.batteryFullHalo.scale.setScalar(1.0 + pulse * 0.08);
      this.batteryFullHaloMat.color.setHex(0x5efcff);
      this.darkArmorMat.emissive.setHex(0x144b66);
      this.darkArmorMat.emissiveIntensity = 0.55 + pulse * 0.25;
    } else if (isHighVoltage) {
      this.batteryFullHaloMat.opacity = isOverheating ? 0.7 : 0.22;
      this.batteryFullHaloMat.color.setHex(0xff2a4b);
      this.darkArmorMat.emissive.setHex(0x4d1022);
      this.darkArmorMat.emissiveIntensity = 0.55;
    } else {
      this.batteryFullHaloMat.opacity = 0.0;
      this.batteryFullHaloMat.color.setHex(0x5efcff);
      this.darkArmorMat.emissive.setHex(0x0d263b);
      this.darkArmorMat.emissiveIntensity = 0.28 + (chargePercent / 100) * 0.28;
    }

    if (isBoosting && isBoostEnding) {
      const auraBlinkFreq = boostTimeLeft <= 1.0 ? 22 : 12;
      const auraVisible = Math.floor(elapsed * auraBlinkFreq) % 2 === 0;
      this.boostAuraGroup.visible = auraVisible;
      this.auraOuterMat.color.setHex(0xffc247);
      this.auraOuterMat.opacity = 0.58;
      this.auraInnerMat.opacity = 0.35;
    } else {
      this.boostAuraGroup.visible = isBoosting;
      if (isBoosting) {
        this.auraOuterMat.color.setHex(0x4ef8ff);
        this.auraOuterMat.opacity = 0.75;
        this.auraInnerMat.opacity = 0.55;
      }
    }
    if (this.boostAuraGroup.visible) {
      this.auraShell1.rotation.x += dt * 9.5;
      this.auraShell1.rotation.y += dt * 12.0;
      this.auraShell2.rotation.z -= dt * 14.0;
      const s = 0.92 + Math.random() * 0.24;
      this.auraShell1.scale.set(s * 0.85, s * 1.2, s * 1.1);
    }
  }
}

/**
 * 火花・電撃スパークパーティクルシステム
 * THREE.InstancedMesh を使用し、最大48〜64個の全パーティクルを「1ドローコール」で高速描画
 */
class SparkParticleSystem {
  constructor(scene, maxParticles = 56) {
    this.maxParticles = maxParticles;
    this.particles = [];
    this.cursor = 0;
    this.activeCount = 0;

    // 作業用オブジェクト（ループ内での new 生成を完全排除）
    this._dummy = new THREE.Object3D();
    this._workColor = new THREE.Color();

    const geo = new THREE.BoxGeometry(0.095, 0.095, 0.3);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
    });

    this.instancedMesh = new THREE.InstancedMesh(geo, mat, maxParticles);
    if (THREE.DynamicDrawUsage !== undefined && this.instancedMesh.instanceMatrix.setUsage) {
      this.instancedMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    }
    this.instancedMesh.frustumCulled = false;
    scene.add(this.instancedMesh);

    this._dummy.scale.set(0, 0, 0);
    this._dummy.updateMatrix();

    for (let i = 0; i < maxParticles; i++) {
      this.instancedMesh.setMatrixAt(i, this._dummy.matrix);
      this._workColor.setHex(0x4deeea);
      this.instancedMesh.setColorAt(i, this._workColor);

      this.particles.push({
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        scale: 1,
        stretchZ: 1,
        life: 0,
        maxLife: 0.28,
        gravity: -14,
      });
    }
    this.instancedMesh.instanceMatrix.needsUpdate = true;
    if (this.instancedMesh.instanceColor) {
      this.instancedMesh.instanceColor.needsUpdate = true;
    }
  }

  emit({
    x,
    y,
    z,
    count = 3,
    colorHex = 0x4deeea,
    altColorHex = 0xffffff,
    spread = 2.5,
    backwardSpeed = 14,
    upwardBias = 2.2,
    scale = 1.0,
    life = 0.28,
  }) {
    // 1回のバーストでプール全体を上書きしすぎないよう上限を調整
    const cappedCount = Math.min(count, Math.max(2, Math.floor(this.maxParticles * 0.42)));

    for (let i = 0; i < cappedCount; i++) {
      const idx = this.cursor;
      const p = this.particles[idx];
      this.cursor = (idx + 1) % this.maxParticles;

      p.x = x + (Math.random() - 0.5) * 0.14;
      p.y = y + (Math.random() - 0.5) * 0.14;
      p.z = z + (Math.random() - 0.5) * 0.14;

      p.vx = (Math.random() - 0.5) * spread * 2;
      p.vy = (Math.random() - 0.25) * spread + upwardBias;
      p.vz = backwardSpeed * (0.6 + Math.random() * 0.7);

      p.scale = scale;
      p.stretchZ = 0.85 + Math.random() * 1.15;
      p.maxLife = life * (0.65 + Math.random() * 0.6);
      p.life = p.maxLife;

      this._workColor.setHex(Math.random() < 0.35 ? altColorHex : colorHex);
      this.instancedMesh.setColorAt(idx, this._workColor);
    }

    if (this.instancedMesh.instanceColor) {
      this.instancedMesh.instanceColor.needsUpdate = true;
    }
  }

  update(dt) {
    let anyUpdated = false;

    for (let i = 0; i < this.maxParticles; i++) {
      const p = this.particles[i];
      if (p.life <= 0) continue;

      anyUpdated = true;
      p.life -= dt;

      if (p.life <= 0) {
        p.life = 0;
        this._dummy.position.set(0, -100, 0);
        this._dummy.scale.set(0, 0, 0);
        this._dummy.updateMatrix();
        this.instancedMesh.setMatrixAt(i, this._dummy.matrix);
        continue;
      }

      p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;

      const t = p.life / p.maxLife;
      const s = p.scale * t;

      this._dummy.position.set(p.x, p.y, p.z);
      this._dummy.lookAt(p.x + p.vx, p.y + p.vy, p.z + p.vz);
      this._dummy.scale.set(s, s, s * p.stretchZ);
      this._dummy.updateMatrix();
      this.instancedMesh.setMatrixAt(i, this._dummy.matrix);
    }

    if (anyUpdated) {
      this.instancedMesh.instanceMatrix.needsUpdate = true;
    }
  }

  clear() {
    this._dummy.position.set(0, -100, 0);
    this._dummy.scale.set(0, 0, 0);
    this._dummy.updateMatrix();

    for (let i = 0; i < this.maxParticles; i++) {
      this.particles[i].life = 0;
      this.instancedMesh.setMatrixAt(i, this._dummy.matrix);
    }
    this.instancedMesh.instanceMatrix.needsUpdate = true;
  }
}
