# Active goal / continuation notes

User authorized full basketball prototype and explicitly requested self-set goal. Active goal was created with create_goal; do not finish/mark complete until final video + comparison + code package verified. User wants genuine sampler-level 50/50 style generation across broad middle world, real left / illustrated right, no hard portal. Seedance discussed: public hosted API has no documented x_t access; continue open model for scientific core. No Seedance access/paid API used.

Working directory: ~/CS180. User instructions reference @RTK.md; no such file found in workspace/ancestor checks. Do not spawn subagents (no authorization). Caveman communication active. Keep progress updates <=60 s apart; do not block tool waits >60 s.

Project: ping-pong-final/basketball-diffusion. Isolated .venv Python 3.11, PyTorch 2.15 / Diffusers 0.37.1 / Transformers 4.57.6. 16GB Apple Silicon, MPS works. Models downloaded/pinned in models.json: SD1.5, Canny, and now Tile ControlNet. Public downloads use token=False because automatic cached HF authentication was expired. No secrets printed.

Source: assets/source-basketball.mp4 (Pexels Samar Layek, 4K60, silent, 6.65 s). Selected assets/source-clip.mp4 is first3.2 s at 1280x720 30fps,96frames. Source inspected: competitive contested possession/shot in first2sec, not a dunk. Source attribution source.json. hero currently source time0.

Sampler: sampler.py. Initial state mixes SAME-noise noised VAE latents A/B, model predictions from real and ink prompts on SAME current state, CFG. Common geometry residuals shared across all branches. Spatial m smoothstep across35–65%width; anchor m0 to source and m1 to target trajectories at every step. finish_bridge in render_video.py feathers decoded middle to exact same source/target outer regions. Unit tests6passed. Actual saved audit literal mixture maxerror0; equivalence with noise-on-clean-mixture error.00390625 duefp16. Reports deliberately do NOT claim perceptually exact midpoint or better than crossfade.

Important QA finding: first stronger endpoint (.80 strength, Canny.85) drifted overlapping players and caused doubled bodies in middle. Ran video render, then stopped own Python PID3857 viaSIGINT after ~8anchors. Completed old anchors retained at outputs/keyframes/875c534cc253. Do NOT treat old pass as final. Its sampler config/model source hash differs from current. Old session30646 exit130.

Current benchmark: session27758, log benchmarks/tile-benchmark.log. New Canny+Tile ControlNet model loaded conditionally if tile_control_scale>0. Current config endpoint_strength.72, middle_strength.52, Canny1.05, Tile.7, CFG7.5, steps32, 768x432, hero_time0.0. Tile model .bin from official lllyasviel repo; diffusers safe loading on Torch2.15. Extra Tile guidance intended to hold body geometry while styles change. Previous strong-Canny-only benchmark (.64/.58/Canny1.3) still had ghosted bodies; old hero assets in outputs/strong-canny and outputs/pre-alignment, initial-benchmark. Need inspect new tile benchmark before full video. Current sampler includes tile support; no video process running now.

If Tile fixes geometry enough: rerun render_video.py. It caches by config+sampler code hash and generates17 anchors at5fps for3.2sec; each anchor endpoint + spatial bridge. First basic benchmark ~34sec endpoint and30sec spatial at768x432; Tile may slower. Dense source-guided forward/backward flow fills inbetween frames, not native video diffusion; 15% confidence-weighted temporal blend on anchors. Model output native768x432, finalpresentation1280x720. Final real35% preserved exactly preencoding; baseline and main have same illustrated35%. Main generated middle30%.

If Tile still doubles bodies: need further geometry alignment/content preservation. Options: register endpoint to source in foreground; or add source geometry regularization, preserving literal initial50% state mix. Do not silently switch to pixel blending or claim prompted imagegen has sampler control. Could compare prediction-only style mixing as ablation if direct state mixing inherently ghosts; report accurately.

Useful scripts already written:
- prepare_models.py: downloads pinned revisions from existing models.json; model paths local caches. Has base,canny,tile.
- prepare_source.py: anonymous Pexels download and exact clip extraction.
- benchmark.py: endpoint, pixel crossfade, decoded clean latent mean (no denoising), actual global middle, spatial bridge, tensor audits; writes benchmarks/first-frame.json.
- render_video.py: models then flows then4final mp4s; outputs/active-run.json records cache. Cannot edit sampler/config after starting render unless restarting cache. --assemble-only computes current config/source hash; matches only unchanged sampler.
- make_report.py: actual tensor audit and image metrics + sampler-ablation.jpg + material-detail-comparison.jpg. Rerun after final benchmark. Never claim metrics prove style quality.
- verify_exports.py: once videos exist, full-decodes all4,96frames30fps3.2s1280x720, measures compressed left/source/right preservation and middle difference, temporal warperror, exports contact sheet. Needs manual visual review afterwards.
- package.py: creates basketball-diffusion-prototype.zip with scripts/configs/metadata/results/sourceclip/audits; excludes venv, model weights, 4Ksource, anchor cache. Run only after final checks.
- run_all.sh: reproduction workflow, sh syntax checked. README has method and caveats but parameter counts and current Tile details MUST be updated to final values.
- test_sampler.py / test_video.py:6tests passed before Tile changes; rerun after final method changes only.

Next actions: inspect tile benchmark log and outputs, decide geometry fix. Start full render only after first-frame acceptable. Need keep user informed of meaningful findings and honest revised time. Original estimate2–4h, after speedbenchmark revised45–90min remaining; QA caused rerender. Goal creation timestamp1795063530; use clock/goal tool for actual elapsed at end. Do not stop task merely because long.

Final completion: make_report, verify_exports, inspect contact sheet/video frames, update README actual settings/Tile/limitations, update milestones all done, package ZIP and test archive; mark goal complete only then. Deliver main video, methodcomparison, ablation, ZIP, short note actual open-model mixing + residual artifacts. Source silent. Need no publish/commit.

## Latest state after geometry refinement

Tile benchmark passed the hardest initial-frame geometry check substantially better. Final config FROZEN:768x432,steps32,endpoint_strength.72 (23steps),middle_strength.52 (16steps),Canny1.05,Tile.70,CFG7.5,hero_time0,seed180. Source/noise method unchanged; genuine literal shared-noise latent mixing remains.

Current final video process: unified exec session98914, log benchmarks/final-video-render.log. Cache outputs/keyframes/16938421ed59. Seven of17anchors done at last check; avg115sec/anchor, about19minsamplingremaining then. All6unit tests passed afterTilechanges (session69391 completed). Old video session30646 is stopped. Do NOT change sampler.py orconfig while finalrender runs:cache signature includes config+sampler source+model revisions+source clip SHA.

New scripts ready: render_style_grid.py generates actual lambda.25/.75 references from same source/endpoints then5panel numerical-weight grid. Must run AFTER final video process ends (avoid twoGPUmodels on16GB). Then run make_report.py (CURRENT ablation/contact images are from older configuration and MUST regenerate), verify_exports.py (now copies2actual video mixed-state audits and correspondingimages into portable benchmarks/outputs). Manualview finalcontact sheet and representative frames. Then updateREADME/milestones, package.py, ZIPintegrity.

README already updated forTile and23/16stepcounts, methodlimits. run_all.sh now invokes stylegrid; uses EXPERIMENT_PYTHON var. prepare_models.py pins existing revisions and preservesmanifest during partial downloads. package.py excludesAGENT_RUN andoldprealignment/initialbench metadata; temporaryoldanchor-progress.jpg moved intooutputs/pre-alignment. Need finalsampling-runtime.json aggregatefromcurrent cache/progress and finalpackage.

Main is3.2sec96frames30fps silent.17actualdiffusionanchors; interveningframes are source-flow-warped, not allindividuallygenerated. Native768x432upscaled1280x720. Real35%left, generatedtransition30%, illustrated35%right. Globalmidpoint is exactlambda.5; videousescontinuousspatial0to1field, notflat.5band. This distinction documented. Do not callstyleweightsperceptually exact.

FINAL: all17anchors +4videos +5weightgrid complete. Six tests passed, full exports96frames passed, actualvideo audits passed, finalcontactsheet manually reviewed. ZIP packaged and integritychecked. Final goal completion pending only final regenerated ZIP integrity and update_goal complete.
