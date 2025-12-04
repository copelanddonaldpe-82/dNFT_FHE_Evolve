pragma solidity ^0.8.24;

import { FHE, euint32, ebool } from "@fhevm/solidity/lib/FHE.sol";
import { SepoliaConfig } from "@fhevm/solidity/config/ZamaConfig.sol";

contract DynamicNFTEvolverFHE is SepoliaConfig {
    using FHE for euint32;
    using FHE for ebool;

    error NotOwner();
    error NotProvider();
    error Paused();
    error RateLimited();
    error InvalidBatch();
    error BatchClosed();
    error BatchNotClosed();
    error StaleWrite();
    error InvalidStateHash();
    error AlreadyProcessed();
    error InvalidCooldown();
    error InvalidBatchSize();

    event ProviderAdded(address indexed provider);
    event ProviderRemoved(address indexed provider);
    event Paused(address indexed account);
    event Unpaused(address indexed account);
    event CooldownUpdated(uint256 oldInterval, uint256 newInterval);
    event BatchOpened(uint256 indexed batchId, address indexed opener);
    event BatchClosed(uint256 indexed batchId, address indexed closer);
    event EncryptedDataSubmitted(address indexed submitter, uint256 indexed batchId, bytes32 encryptedData);
    event DecryptionRequested(uint256 indexed requestId, uint256 indexed batchId, bytes32 stateHash);
    event DecryptionCompleted(uint256 indexed requestId, uint256 indexed batchId, uint256 evolutionScore);
    event EvolutionApplied(uint256 indexed tokenId, uint256 evolutionScore);

    bool public paused;
    uint256 public constant MIN_INTERVAL = 5 seconds;
    uint256 public cooldownInterval = 30 seconds;
    uint256 public maxBatchSize = 100;

    mapping(address => bool) public isProvider;
    mapping(address => uint256) public lastActionAt;
    mapping(uint256 => Batch) public batches;
    mapping(uint256 => DecryptionContext) public decryptionContexts;
    mapping(uint256 => uint256) public tokenEvolutionScores;

    struct EncryptedData {
        euint32 activityScore;
        euint32 nftCount;
        euint32 walletAge;
    }

    struct Batch {
        uint256 id;
        bool isActive;
        uint256 dataCount;
        mapping(uint256 => EncryptedData) encryptedData;
    }

    struct DecryptionContext {
        uint256 batchId;
        bytes32 stateHash;
        bool processed;
    }

    modifier onlyOwner() {
        if (msg.sender != owner()) revert NotOwner();
        _;
    }

    modifier onlyProvider() {
        if (!isProvider[msg.sender]) revert NotProvider();
        _;
    }

    modifier whenNotPaused() {
        if (paused) revert Paused();
        _;
    }

    modifier rateLimited() {
        if (block.timestamp < lastActionAt[msg.sender] + cooldownInterval) {
            revert RateLimited();
        }
        lastActionAt[msg.sender] = block.timestamp;
        _;
    }

    constructor() {
        _transferOwnership(msg.sender);
        isProvider[msg.sender] = true;
        emit ProviderAdded(msg.sender);
    }

    function pause() external onlyOwner {
        paused = true;
        emit Paused(msg.sender);
    }

    function unpause() external onlyOwner {
        paused = false;
        emit Unpaused(msg.sender);
    }

    function setCooldownInterval(uint256 newInterval) external onlyOwner {
        if (newInterval < MIN_INTERVAL) revert InvalidCooldown();
        uint256 oldInterval = cooldownInterval;
        cooldownInterval = newInterval;
        emit CooldownUpdated(oldInterval, newInterval);
    }

    function setMaxBatchSize(uint256 newMaxBatchSize) external onlyOwner {
        if (newMaxBatchSize == 0) revert InvalidBatchSize();
        maxBatchSize = newMaxBatchSize;
    }

    function addProvider(address provider) external onlyOwner {
        if (!isProvider[provider]) {
            isProvider[provider] = true;
            emit ProviderAdded(provider);
        }
    }

    function removeProvider(address provider) external onlyOwner {
        if (isProvider[provider]) {
            isProvider[provider] = false;
            emit ProviderRemoved(provider);
        }
    }

    function openBatch() external onlyProvider whenNotPaused rateLimited {
        uint256 batchId = batches.length;
        Batch storage batch = batches[batchId];
        batch.id = batchId;
        batch.isActive = true;
        batch.dataCount = 0;
        emit BatchOpened(batchId, msg.sender);
    }

    function closeBatch(uint256 batchId) external onlyProvider whenNotPaused {
        if (batchId >= batches.length) revert InvalidBatch();
        Batch storage batch = batches[batchId];
        if (!batch.isActive) revert BatchClosed();
        batch.isActive = false;
        emit BatchClosed(batchId, msg.sender);
    }

    function submitEncryptedData(
        uint256 batchId,
        euint32 activityScore,
        euint32 nftCount,
        euint32 walletAge
    ) external onlyProvider whenNotPaused rateLimited {
        if (batchId >= batches.length) revert InvalidBatch();
        Batch storage batch = batches[batchId];
        if (!batch.isActive) revert BatchClosed();
        if (batch.dataCount >= maxBatchSize) revert InvalidBatchSize();

        EncryptedData storage data = batch.encryptedData[batch.dataCount];
        data.activityScore = _initIfNeeded(activityScore);
        data.nftCount = _initIfNeeded(nftCount);
        data.walletAge = _initIfNeeded(walletAge);

        bytes32 encryptedDataHash = keccak256(abi.encode(
            FHE.toBytes32(data.activityScore),
            FHE.toBytes32(data.nftCount),
            FHE.toBytes32(data.walletAge)
        ));
        emit EncryptedDataSubmitted(msg.sender, batchId, encryptedDataHash);

        batch.dataCount++;
    }

    function requestBatchDecryption(uint256 batchId) external onlyProvider whenNotPaused rateLimited {
        if (batchId >= batches.length) revert InvalidBatch();
        Batch storage batch = batches[batchId];
        if (batch.isActive) revert BatchNotClosed();

        bytes32[] memory cts = new bytes32[](batch.dataCount * 3);
        for (uint256 i = 0; i < batch.dataCount; i++) {
            EncryptedData storage data = batch.encryptedData[i];
            cts[i * 3] = FHE.toBytes32(data.activityScore);
            cts[i * 3 + 1] = FHE.toBytes32(data.nftCount);
            cts[i * 3 + 2] = FHE.toBytes32(data.walletAge);
        }

        bytes32 stateHash = _hashCiphertexts(cts);
        uint256 requestId = FHE.requestDecryption(cts, this.handleDecryptionCallback.selector);

        decryptionContexts[requestId] = DecryptionContext({
            batchId: batchId,
            stateHash: stateHash,
            processed: false
        });

        emit DecryptionRequested(requestId, batchId, stateHash);
    }

    function handleDecryptionCallback(
        uint256 requestId,
        bytes memory cleartexts,
        bytes memory proof
    ) public {
        if (decryptionContexts[requestId].processed) revert AlreadyProcessed();

        DecryptionContext storage context = decryptionContexts[requestId];
        Batch storage batch = batches[context.batchId];

        bytes32[] memory cts = new bytes32[](batch.dataCount * 3);
        for (uint256 i = 0; i < batch.dataCount; i++) {
            EncryptedData storage data = batch.encryptedData[i];
            cts[i * 3] = FHE.toBytes32(data.activityScore);
            cts[i * 3 + 1] = FHE.toBytes32(data.nftCount);
            cts[i * 3 + 2] = FHE.toBytes32(data.walletAge);
        }

        bytes32 currHash = _hashCiphertexts(cts);
        if (currHash != context.stateHash) revert InvalidStateHash();

        FHE.checkSignatures(requestId, cleartexts, proof);

        uint256 evolutionScore;
        uint256 totalScore;
        uint256 idx = 0;
        for (uint256 i = 0; i < batch.dataCount; i++) {
            uint32 activityScore = abi.decode(cleartexts, (uint32));
            uint32 nftCount = abi.decode(cleartexts, (uint32));
            uint32 walletAge = abi.decode(cleartexts, (uint32));
            idx += 12; // 3 * 4 bytes per uint32

            uint256 score = (uint256(activityScore) * 4 + uint256(nftCount) * 2 + uint256(walletAge)) / 7;
            totalScore += score;
        }
        evolutionScore = totalScore / batch.dataCount;

        context.processed = true;
        emit DecryptionCompleted(requestId, context.batchId, evolutionScore);

        _applyEvolution(context.batchId, evolutionScore);
    }

    function _applyEvolution(uint256 batchId, uint256 evolutionScore) internal {
        // In a real implementation, this would update the NFT's state
        // For this example, we'll just store the score for the batch
        tokenEvolutionScores[batchId] = evolutionScore;
        emit EvolutionApplied(batchId, evolutionScore);
    }

    function _hashCiphertexts(bytes32[] memory cts) internal pure returns (bytes32) {
        return keccak256(abi.encode(cts, address(this)));
    }

    function _initIfNeeded(euint32 x) internal returns (euint32) {
        if (!FHE.isInitialized(x)) {
            x = FHE.asEuint32(0);
        }
        return x;
    }

    function _requireInitialized(euint32 x, string memory tag) internal pure {
        if (!FHE.isInitialized(x)) {
            revert(string(abi.encodePacked(tag, " not initialized")));
        }
    }
}